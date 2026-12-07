import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";

import { runCli } from "../src/cli.ts";
import { credsPath } from "../src/creds.ts";
import { json, makeHarness, saveCreds, TOKEN } from "./harness.ts";

const heartbeatOk = () =>
  json(200, { environmentId: "env_abc", status: "online", nextHeartbeatSeconds: 30 });

describe("paired commands send the machine token only to the paired server", () => {
  for (const argv of [
    ["status", "--server", "https://evil.test"],
    ["unpair", "--server", "https://evil.test"],
    ["connect", "--server", "https://evil.test"],
    ["agent", "start", "--server", "https://evil.test"],
  ]) {
    test(`${argv.slice(0, -2).join(" ")} refuses another --server with exit 2 and sends nothing`, async () => {
      const h = makeHarness(heartbeatOk);

      saveCreds(h);

      expect(await runCli(argv, h.deps)).toBe(2);
      expect(h.calls).toEqual([]);
      expect(h.spawned).toEqual([]);
      expect(h.err()).toContain("paired with https://cloud.test");
      expect(h.err()).toContain("--server names https://evil.test");
      expect(h.out() + h.err()).not.toContain(TOKEN);
      expect(existsSync(credsPath(h.deps))).toBe(true);
    });
  }

  test("refuses a different SCUTTLE_CONNECT_URL or SCUTTLE_CLOUD_URL", async () => {
    const connect = makeHarness(heartbeatOk, {
      env: { SCUTTLE_CONNECT_URL: "https://elsewhere.test" },
    });
    saveCreds(connect);
    expect(await runCli(["status"], connect.deps)).toBe(2);
    expect(connect.calls).toEqual([]);
    expect(connect.err()).toContain("SCUTTLE_CONNECT_URL names https://elsewhere.test");

    const legacy = makeHarness(heartbeatOk, {
      env: { SCUTTLE_CLOUD_URL: "https://elsewhere.test" },
    });
    saveCreds(legacy);
    expect(await runCli(["status"], legacy.deps)).toBe(2);
    expect(legacy.calls).toEqual([]);
    expect(legacy.err()).toContain("SCUTTLE_CLOUD_URL names https://elsewhere.test");
  });

  test("accepts --server naming the paired server with a trailing slash", async () => {
    const h = makeHarness(heartbeatOk);

    saveCreds(h);

    expect(await runCli(["status", "--server", "https://cloud.test/"], h.deps)).toBe(0);
    expect(h.calls.map((call) => call.url)).toEqual([
      "https://cloud.test/v1/environments/env_abc/heartbeat",
    ]);
  });
});

describe("scuttle pair --server", () => {
  for (const server of [
    "http://cloud.example",
    "ftp://cloud.example",
    "https://user:pass@cloud.example",
    "not a url",
  ]) {
    test(`refuses ${server} with exit 2 and sends nothing`, async () => {
      const h = makeHarness(heartbeatOk);

      expect(await runCli(["pair", "--server", server], h.deps)).toBe(2);
      expect(h.calls).toEqual([]);
      expect(h.err()).toContain("--server must be a full https URL");
    });
  }

  test("refuses a plain http SCUTTLE_CONNECT_URL or SCUTTLE_CLOUD_URL for a remote host", async () => {
    const connect = makeHarness(heartbeatOk, {
      env: { SCUTTLE_CONNECT_URL: "http://connect.example" },
    });
    expect(await runCli(["pair"], connect.deps)).toBe(2);
    expect(connect.calls).toEqual([]);
    expect(connect.err()).toContain("SCUTTLE_CONNECT_URL must be a full https URL");

    const legacy = makeHarness(heartbeatOk, { env: { SCUTTLE_CLOUD_URL: "http://cloud.example" } });
    expect(await runCli(["pair"], legacy.deps)).toBe(2);
    expect(legacy.calls).toEqual([]);
    expect(legacy.err()).toContain("SCUTTLE_CLOUD_URL must be a full https URL");
  });

  for (const server of ["http://localhost:8787", "http://127.0.0.1:8787", "http://[::1]:8787"]) {
    test(`allows plain http on this machine (${server})`, async () => {
      const h = makeHarness(() => new Error("offline"));

      expect(await runCli(["pair", "--server", server], h.deps)).toBe(1);
      expect(h.calls[0]?.url).toBe(`${server}/v1/environments/pair/start`);
    });
  }
});
