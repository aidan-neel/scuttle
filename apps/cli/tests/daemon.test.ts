import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { runCli } from "../src/cli.ts";
import { REVOKED_RETRY_MS } from "../src/daemon.ts";
import {
  creds,
  type Harness,
  json,
  makeHarness,
  saveCreds,
  SERVER_TOKEN,
  TOKEN,
} from "./harness.ts";

const FRESH = "mt_fresh_token_after_pair_force_000";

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
    h.deps.sleep = async () => {
      if (heartbeatTokens(h).length > 0) h.controller.abort();
    };

    expect(await runCli(["service", "run"], h.deps)).toBe(0);
    expect(h.err()).toContain("Port 4310 on 127.0.0.1 is already in use");
    expect(heartbeatTokens(h)).toEqual([`Bearer ${TOKEN}`]);
  });

  test("waits instead of exiting when the token is revoked, then resumes with new credentials", async () => {
    const fresh = FRESH;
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

  test("retries binding port 4310 until the other server lets go of it", async () => {
    let attempts = 0;
    const h = makeHarness(
      (call) => (call.url.endsWith("/api/health") ? json(200) : json(200, ONLINE)),
      {
        startServer: async () => {
          attempts += 1;

          if (attempts === 1) throw Object.assign(new Error("in use"), { code: "EADDRINUSE" });

          return { port: 4310, authToken: SERVER_TOKEN, stop: async () => {} };
        },
      },
    );

    saveCreds(h);
    h.deps.sleep = async () => {
      if (attempts === 2) h.controller.abort();
    };

    expect(await runCli(["service", "run"], h.deps)).toBe(0);
    expect(attempts).toBe(2);
    expect(h.err().match(/Retrying every 30 s/g)).toHaveLength(1);
    expect(h.out()).toContain("Scuttle is running at http://127.0.0.1:4310");
  });

  test("retries a revoked token after a long pause, since a 404 can be transient", async () => {
    let clock = Date.parse("2026-12-06T12:00:00.000Z");
    let beats = 0;
    const h = makeHarness((call) => {
      if (call.url.endsWith("/api/health")) return json(200);

      beats += 1;

      return beats === 1 ? json(404, { error: "not found" }) : json(200, ONLINE);
    });

    saveCreds(h);
    h.deps.now = () => clock;
    h.deps.sleep = async (ms) => {
      clock += ms;

      if (beats === 2) h.controller.abort();
    };

    expect(await runCli(["service", "run"], h.deps)).toBe(0);
    expect(heartbeatTokens(h)).toEqual([`Bearer ${TOKEN}`, `Bearer ${TOKEN}`]);
    expect(clock - Date.parse("2026-12-06T12:00:00.000Z")).toBeGreaterThanOrEqual(REVOKED_RETRY_MS);
  });

  test("switches to new credentials saved while heartbeats are running", async () => {
    const h = makeHarness((call) =>
      call.url.endsWith("/api/health") ? json(200) : json(200, ONLINE),
    );
    let sleeps = 0;

    saveCreds(h);
    h.deps.sleep = async () => {
      sleeps += 1;

      if (sleeps === 1) saveCreds(h, { ...creds, machineToken: FRESH });

      if (heartbeatTokens(h).length === 2) h.controller.abort();
    };

    expect(await runCli(["service", "run"], h.deps)).toBe(0);
    expect(heartbeatTokens(h)).toEqual([`Bearer ${TOKEN}`, `Bearer ${FRESH}`]);
  });

  test("skips duplicate CLI heartbeats when the embedded server handles heartbeats", async () => {
    const h = makeHarness(() => json(200, ONLINE), {
      startServer: async () => {
        setTimeout(() => h.controller.abort(), 10);

        return {
          port: 4310,
          authToken: SERVER_TOKEN,
          handlesHeartbeats: true,
          stop: async () => {},
        };
      },
    });

    saveCreds(h);

    expect(await runCli(["service", "run"], h.deps)).toBe(0);
    expect(heartbeatTokens(h)).toEqual([]);
  });

  test("waits until idle and exits cleanly after a binary update so the supervisor restarts", async () => {
    let busyChecks = 0;
    let stopped = 0;
    const h = makeHarness(() => json(200, ONLINE), {
      startServer: async (_request, callbacks) => {
        setTimeout(() => callbacks?.onBinaryUpdated?.("0.9.0"), 5);

        return {
          port: 4310,
          authToken: SERVER_TOKEN,
          handlesHeartbeats: true,
          isBusy: async () => {
            busyChecks += 1;

            return busyChecks < 3;
          },
          stop: async () => {
            stopped += 1;
          },
        };
      },
    });

    expect(await runCli(["service", "run"], h.deps)).toBe(0);
    expect(busyChecks).toBe(3);
    expect(stopped).toBe(1);
    expect(h.out()).toContain("Waiting for active turns to finish before restarting");
    expect(h.out()).toContain("Updated Scuttle to v0.9.0. Restarting service...");
  });
});
