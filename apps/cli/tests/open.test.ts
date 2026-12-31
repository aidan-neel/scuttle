import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { publishServerToken } from "@scuttle/server/serverToken";
import { writeBotsMcpDiscovery } from "@scuttle/server/botsMcp";

import { runCli } from "../src/cli.ts";
import { authHeaders } from "../src/localServer.ts";
import { type Harness, json, makeHarness, SERVER_TOKEN } from "./harness.ts";

const URL_4310 = "http://127.0.0.1:4310";
const LINK = `${URL_4310}/auth/login?token=one-time-code`;

const issuesCode = () => json(200, { code: "one-time-code" });

const running = (h: Harness, dataDir = join(h.home, ".scuttle"), url = URL_4310) => {
  publishServerToken(dataDir, SERVER_TOKEN);
  writeBotsMcpDiscovery(dataDir, { url: `${url}/mcp/bots`, pid: 4100, now: new Date() });
};

describe("scuttle open", () => {
  test("trades the server token for a one-time link and opens it", async () => {
    const h = makeHarness(issuesCode);

    running(h);

    expect(await runCli(["open"], h.deps)).toBe(0);
    expect(h.calls).toMatchObject([
      {
        method: "POST",
        url: `${URL_4310}/api/auth/login-code`,
        authorization: `Bearer ${SERVER_TOKEN}`,
      },
    ]);
    expect(h.opened).toEqual([LINK]);
    expect(h.out()).toContain(`${LINK}\n`);
    expect(h.out() + h.err()).not.toContain(SERVER_TOKEN);
  });

  test("uses the server in --data-dir", async () => {
    const h = makeHarness(issuesCode);
    const dataDir = join(h.home, "elsewhere");

    running(h);
    running(h, dataDir, "http://127.0.0.1:5000");

    expect(await runCli(["open", "--data-dir", dataDir], h.deps)).toBe(0);
    expect(h.opened).toEqual(["http://127.0.0.1:5000/auth/login?token=one-time-code"]);
  });

  test("prints the link when no browser opens", async () => {
    const h = makeHarness(issuesCode, { openUrl: async () => false });

    running(h);

    expect(await runCli(["open"], h.deps)).toBe(0);
    expect(h.out()).toContain(LINK);
    expect(h.err()).toContain("Could not open a browser. Open the link yourself.");
  });

  test("fails without a running Scuttle, or when it refuses the token", async () => {
    const stopped = makeHarness(issuesCode);
    const refused = makeHarness(() => json(401, { error: "no" }));

    running(refused);

    expect(await runCli(["open"], stopped.deps)).toBe(1);
    expect(stopped.calls).toEqual([]);
    expect(await runCli(["open"], refused.deps)).toBe(1);
    expect(refused.err()).toContain(`Could not sign in to Scuttle at ${URL_4310}.`);
    expect([...stopped.opened, ...refused.opened]).toEqual([]);
  });
});

describe("the local server token", () => {
  test("goes only to the server that wrote it", () => {
    const h = makeHarness(issuesCode);

    running(h);

    const signed = { authorization: `Bearer ${SERVER_TOKEN}` };

    expect(authHeaders(h.deps, "http://localhost:4310/")).toEqual(signed);
    expect(authHeaders(h.deps, URL_4310)).toEqual(signed);
    expect(authHeaders(h.deps, "http://127.0.0.1:4311")).toEqual({});
    expect(authHeaders(h.deps, "http://evil.test:4310")).toEqual({});
  });
});
