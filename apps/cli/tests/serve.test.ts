import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { runCli } from "../src/cli.ts";
import { makeHarness } from "./harness.ts";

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
      startServer: async () => ({ port: 41234, stop: async () => {} }),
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

  test("warns that a non-loopback --host has no login and prints a URL this machine can open", async () => {
    const { h, code } = await serveUntilStopped(["--host", "0.0.0.0"]);

    expect(code).toBe(0);
    expect(h.served[0]?.host).toBe("0.0.0.0");
    expect(h.out()).toContain("Scuttle is running at http://127.0.0.1:4310\n");
    expect(h.err()).toContain("Warning: listening on 0.0.0.0, so other machines can reach");
    expect(h.err()).toContain("Scuttle has no login.");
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

  test("--open opens the URL, and says so when no browser opens", async () => {
    const opened = await serveUntilStopped(["--open"]);
    const failed = makeHarness(offline, { openUrl: async () => false });

    await serveUntilStopped(["--open"], failed);

    expect(opened.h.opened).toEqual(["http://127.0.0.1:4310"]);
    expect(failed.err()).toContain(
      "Could not open a browser. Open http://127.0.0.1:4310 yourself.",
    );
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
