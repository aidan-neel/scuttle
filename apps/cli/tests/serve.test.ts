import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { runCli } from "../src/cli.ts";
import { json, makeHarness, SERVER_TOKEN } from "./harness.ts";

const offline = () => new Error("offline");

const serveUntilStopped = async (argv: string[], h = makeHarness(offline)) => {
  const exit = runCli(["serve", ...argv], h.deps);

  await Bun.sleep(0);
  h.controller.abort();

  return { h, code: await exit };
};

describe("scuttle serve", () => {
  test("listens on 127.0.0.1:4310 with state in ~/.scuttle by default, then stops on Ctrl-C", async () => {
    const { h, code } = await serveUntilStopped([]);

    expect(code).toBe(0);
    expect(h.served).toEqual([
      {
        host: "127.0.0.1",
        port: 4310,
        stateDir: join(h.home, ".scuttle"),
        seedCwdProject: true,
      },
    ]);
    expect(h.out()).toContain("Scuttle is running at http://127.0.0.1:4310\n");
    expect(h.out()).toEndWith("Stopping Scuttle...\nStopped.\n");
    expect(h.stops()).toBe(1);
    expect(h.err()).toBe("");
    expect(h.opened).toEqual([]);
  });

  test("prints the port the server picked for --port 0", async () => {
    const h = makeHarness(offline, {
      startServer: async () => ({ port: 41234, authToken: SERVER_TOKEN, stop: async () => {} }),
    });
    const { code } = await serveUntilStopped(["--port", "0"], h);

    expect(code).toBe(0);
    expect(h.out()).toContain("Scuttle is running at http://127.0.0.1:41234\n");
  });

  test("keeps state in SCUTTLE_HOME, or in --state-dir relative to the working directory", async () => {
    const home = makeHarness(offline, { env: { SCUTTLE_HOME: "/srv/scuttle" } });
    const relative = makeHarness(offline);
    const tilde = makeHarness(offline);

    await serveUntilStopped([], home);
    await serveUntilStopped(["--state-dir", "state"], relative);
    await serveUntilStopped(["--state-dir", "~/scuttle-state"], tilde);

    expect(home.served[0]?.stateDir).toBe("/srv/scuttle");
    expect(relative.served[0]?.stateDir).toBe(join(relative.deps.cwd, "state"));
    expect(tilde.served[0]?.stateDir).toBe(join(tilde.home, "scuttle-state"));
  });

  test("does not add the home directory as a project", async () => {
    const atHome = makeHarness(offline, { cwd: "/home/ada", homeDir: "/home/ada" });

    await serveUntilStopped([], atHome);

    expect(atHome.served[0]?.seedCwdProject).toBe(false);
  });

  for (const port of ["-1", "65536", "http", "80.5", ""]) {
    test(`refuses --port "${port}" with exit 2 and starts nothing`, async () => {
      const h = makeHarness(offline);

      expect(await runCli(["serve", `--port=${port}`], h.deps)).toBe(2);
      expect(h.served).toEqual([]);
      expect(h.err()).toContain("--port must be a whole number from 0 to 65535");
    });
  }

  test("warns that a non-loopback --host is not encrypted and prints a URL this machine can open", async () => {
    const { h, code } = await serveUntilStopped(["--host", "0.0.0.0"]);

    expect(code).toBe(0);
    expect(h.served[0]?.host).toBe("0.0.0.0");
    expect(h.out()).toContain("Scuttle is running at http://127.0.0.1:4310\n");
    expect(h.err()).toContain("Warning: listening on 0.0.0.0, so other machines can reach");
    expect(h.err()).toContain("the connection is not encrypted");
  });

  for (const [host, url] of [
    ["::1", "http://[::1]:4310"],
    ["::", "http://[::1]:4310"],
    ["localhost", "http://localhost:4310"],
    ["127.0.0.2", "http://127.0.0.2:4310"],
  ] as const) {
    test(`prints ${url} for --host ${host}`, async () => {
      const { h } = await serveUntilStopped(["--host", host]);

      expect(h.out()).toContain(`Scuttle is running at ${url}\n`);
      expect(h.err().includes("Warning")).toBe(host === "::");
    });
  }

  test("--open opens a one-time link, and keeps it and the token out of a log", async () => {
    const h = makeHarness(() => json(200, { code: "one-time-code" }));

    await serveUntilStopped(["--open"], h);

    expect(h.calls).toEqual([
      {
        method: "POST",
        url: "http://127.0.0.1:4310/api/auth/login-code",
        authorization: `Bearer ${SERVER_TOKEN}`,
        body: undefined,
      },
    ]);
    expect(h.opened).toEqual(["http://127.0.0.1:4310/auth/login?token=one-time-code"]);
    expect(h.out() + h.err()).not.toContain("one-time-code");
    expect(h.out() + h.err()).not.toContain(SERVER_TOKEN);
  });

  test("prints a sign-in link in a terminal", async () => {
    const h = makeHarness(() => json(200, { code: "one-time-code" }), { interactive: true });

    await serveUntilStopped([], h);

    expect(h.out()).toContain("Sign in: http://127.0.0.1:4310/auth/login?token=one-time-code\n");
    expect(h.out()).not.toContain(SERVER_TOKEN);
    expect(h.opened).toEqual([]);
  });

  test("--open says so when no browser opens", async () => {
    const noBrowser = makeHarness(() => json(200, { code: "c" }), { openUrl: async () => false });
    const noLink = makeHarness(offline);

    await serveUntilStopped(["--open"], noBrowser);
    await serveUntilStopped(["--open"], noLink);

    for (const h of [noBrowser, noLink])
      expect(h.err()).toContain("Could not open a browser. Run `scuttle open` for a link.");
    expect(noLink.opened).toEqual([]);
  });

  test("explains a port that is already in use with exit 1", async () => {
    const inUse = Object.assign(new Error("Failed to start server. Is port 4310 in use?"), {
      code: "EADDRINUSE",
    });
    const h = makeHarness(offline, {
      startServer: async () => {
        throw inUse;
      },
    });

    expect(await runCli(["serve"], h.deps)).toBe(1);
    expect(h.err()).toContain("Port 4310 on 127.0.0.1 is already in use.");
    expect(h.err()).toContain("--port 0 picks a free port");
    expect(h.out()).toBe("");
  });

  test("warns when the build has no embedded web UI", async () => {
    const h = makeHarness(offline, { webUiEmbedded: false });

    await serveUntilStopped([], h);

    expect(h.err()).toContain("no embedded web UI");
  });

  test("never calls Scuttle Connect", async () => {
    const { h } = await serveUntilStopped([]);

    expect(h.calls).toEqual([]);
  });
});
