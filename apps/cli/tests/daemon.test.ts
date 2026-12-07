import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { runCli } from "../src/cli.ts";
import { creds, type Harness, json, makeHarness, saveCreds, TOKEN } from "./harness.ts";

const ONLINE = { environmentId: "env_abc", status: "online", nextHeartbeatSeconds: 30 };

const heartbeatTokens = (h: Harness) =>
  h.calls.filter((c) => c.url.endsWith("/heartbeat")).map((c) => c.authorization);

describe("scuttle service run", () => {
  test("serves Scuttle on 127.0.0.1:4310, heartbeats with its health, and stops it on SIGTERM", async () => {
    const h = makeHarness((call) =>
      call.url.endsWith("/api/health") ? json(200) : json(200, ONLINE),
    );

    saveCreds(h);
    h.deps.sleep = async () => h.controller.abort();

    expect(await runCli(["service", "run"], h.deps)).toBe(0);
    expect(h.served).toEqual([
      {
        host: "127.0.0.1",
        port: 4310,
        stateDir: join(h.home, ".scuttle"),
        seedCwdProject: false,
      },
    ]);
    expect(h.calls.map((c) => c.url)).toEqual([
      "http://127.0.0.1:4310/api/health",
      "https://cloud.test/v1/environments/env_abc/heartbeat",
    ]);
    expect(h.calls[1]?.body).toMatchObject({ localServer: "up" });
    expect(h.stops()).toBe(1);
    expect(h.out()).toContain("Scuttle service stopped.");
  });

  test("keeps heartbeating when port 4310 is already taken by another Scuttle server", async () => {
    const h = makeHarness(
      (call) => (call.url.endsWith("/api/health") ? json(200) : json(200, ONLINE)),
      {
        startServer: async () => {
          throw Object.assign(new Error("in use"), { code: "EADDRINUSE" });
        },
      },
    );

    saveCreds(h);
    h.deps.sleep = async () => h.controller.abort();

    expect(await runCli(["service", "run"], h.deps)).toBe(0);
    expect(h.err()).toContain("Port 4310 on 127.0.0.1 is already in use");
    expect(heartbeatTokens(h)).toEqual([`Bearer ${TOKEN}`]);
  });

  test("waits instead of exiting when the token is revoked, then resumes with new credentials", async () => {
    const fresh = "mt_fresh_token_after_pair_force_000";
    const h = makeHarness((call) => {
      if (call.url.endsWith("/api/health")) return json(200);

      return call.authorization === `Bearer ${TOKEN}`
        ? json(401, { error: "revoked" })
        : json(200, ONLINE);
    });
    let sleeps = 0;

    saveCreds(h);
    h.deps.sleep = async () => {
      sleeps += 1;

      if (sleeps === 1) saveCreds(h, { ...creds, machineToken: fresh });

      if (heartbeatTokens(h).length === 2) h.controller.abort();
    };

    expect(await runCli(["service", "run"], h.deps)).toBe(0);
    expect(heartbeatTokens(h)).toEqual([`Bearer ${TOKEN}`, `Bearer ${fresh}`]);
    expect(h.err().match(/revoked or removed/g)).toHaveLength(1);
  });

  test("waits for a pairing instead of exiting when no credentials are saved", async () => {
    const h = makeHarness((call) =>
      call.url.endsWith("/api/health") ? json(200) : json(200, ONLINE),
    );
    let sleeps = 0;

    h.deps.sleep = async () => {
      sleeps += 1;

      if (sleeps === 1) saveCreds(h);

      if (heartbeatTokens(h).length === 1) h.controller.abort();
    };

    expect(await runCli(["service", "run"], h.deps)).toBe(0);
    expect(h.err().match(/Not paired/g)).toHaveLength(1);
    expect(heartbeatTokens(h)).toEqual([`Bearer ${TOKEN}`]);
  });
});
