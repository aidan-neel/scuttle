import { describe, expect, test } from "bun:test";

import { runCli } from "../src/cli.ts";
import { isClockJump } from "../src/heartbeat.ts";
import { type Call, type Harness, json, makeHarness, saveCreds } from "./harness.ts";

const START = Date.parse("2026-12-06T12:00:00.000Z");

const ONLINE = { environmentId: "env_abc", status: "online", nextHeartbeatSeconds: 30 };

const heartbeats = (h: Harness): Call[] => h.calls.filter((c) => c.url.endsWith("/heartbeat"));

/**
 * Drives a fake clock and records the total wait after each heartbeat, stopping once
 * `beats` heartbeats have completed their waits. `jumpMs` adds wall-clock time a sleep
 * step did not account for, as a suspended machine does.
 */
function recordWaits(h: Harness, beats: number, jumpMs: (beat: number) => number = () => 0) {
  const waits: number[] = [];
  let clock = START;

  h.deps.now = () => clock;
  h.deps.sleep = async (ms) => {
    const beat = heartbeats(h).length;

    if (beat > beats) return h.controller.abort();

    waits[beat - 1] = (waits[beat - 1] ?? 0) + ms;
    clock += ms + jumpMs(beat);
  };

  return waits;
}

const healthUp = (respond: (call: Call) => Response | Error) => (call: Call) =>
  call.url.endsWith("/api/health") ? json(200) : respond(call);

describe("heartbeat loop", () => {
  test("backs off exponentially while Scuttle Connect is unreachable and never exits", async () => {
    const h = makeHarness(healthUp(() => new Error("getaddrinfo ENOTFOUND cloud.test")));

    saveCreds(h);

    const waits = recordWaits(h, 5);

    expect(await runCli(["connect"], h.deps)).toBe(0);
    expect(waits).toEqual([5000, 10_000, 20_000, 30_000, 30_000]);
    expect(h.err().match(/Heartbeat failed/g)).toHaveLength(1);
  });

  test("spreads retries by ±20% jitter and caps them at 30 seconds", async () => {
    const low = makeHarness(
      healthUp(() => new Error("offline")),
      { random: () => 0 },
    );
    const high = makeHarness(
      healthUp(() => new Error("offline")),
      { random: () => 1 },
    );

    saveCreds(low);
    saveCreds(high);

    const lowWaits = recordWaits(low, 4);
    const highWaits = recordWaits(high, 4);

    await runCli(["connect"], low.deps);
    await runCli(["connect"], high.deps);

    expect(lowWaits).toEqual([4000, 8000, 16_000, 24_000]);
    expect(highWaits).toEqual([6000, 12_000, 24_000, 30_000]);
  });

  test("treats 5xx answers as transient and returns to the steady cadence on recovery", async () => {
    let beats = 0;
    const h = makeHarness(
      healthUp(() => {
        beats += 1;

        return beats <= 2 ? json(503, { error: "maintenance" }) : json(200, ONLINE);
      }),
    );

    saveCreds(h);

    const waits = recordWaits(h, 4);

    expect(await runCli(["connect"], h.deps)).toBe(0);
    expect(waits).toEqual([5000, 10_000, 30_000, 30_000]);
    expect(h.err()).toContain("answered 503: maintenance");
    expect(h.out()).toContain("Reconnected to Scuttle Connect.");
  });

  test("heartbeats right away when the wall clock jumps ahead after sleep", async () => {
    const h = makeHarness(healthUp(() => json(200, ONLINE)));

    saveCreds(h);

    const waits = recordWaits(h, 2, (beat) => (beat === 1 ? 3_600_000 : 0));

    expect(await runCli(["connect"], h.deps)).toBe(0);
    expect(waits).toEqual([5000, 30_000]);
    expect(h.out()).toContain("Woke from sleep. Sending a heartbeat now.");
  });

  test("waits in short steps so a wake is noticed within one step", async () => {
    const h = makeHarness(healthUp(() => json(200, ONLINE)));
    const steps: number[] = [];

    saveCreds(h);
    h.deps.sleep = async (ms) => {
      steps.push(ms);

      if (steps.length === 6) h.controller.abort();
    };

    await runCli(["connect"], h.deps);

    expect(steps).toEqual([5000, 5000, 5000, 5000, 5000, 5000]);
  });

  test("forwards remote updateRequest to the local server once per request id", async () => {
    const withUpdate = {
      ...ONLINE,
      updateRequest: { id: "req-42", requestedAt: "2026-12-06T12:00:00.000Z" },
    };
    const h = makeHarness((call) => {
      if (call.url.endsWith("/api/health")) return json(200);
      if (call.url.endsWith("/api/updates/local-apply")) return json(200, { ok: true });

      return json(200, withUpdate);
    });

    saveCreds(h);
    recordWaits(h, 2);

    expect(await runCli(["connect"], h.deps)).toBe(0);

    const forwards = h.calls.filter((call) => call.url.endsWith("/api/updates/local-apply"));
    expect(forwards).toHaveLength(1);
    expect(forwards[0]?.body).toEqual({ requestId: "req-42" });
  });
});

describe("isClockJump", () => {
  test("flags a step that took more than twice as long as planned", () => {
    expect(isClockJump(5000, 10_001)).toBe(true);
    expect(isClockJump(5000, 10_000)).toBe(false);
    expect(isClockJump(5000, 5050)).toBe(false);
  });

  test("ignores short steps that ran a little late and clocks that moved backwards", () => {
    expect(isClockJump(1, 50)).toBe(false);
    expect(isClockJump(5000, -60_000)).toBe(false);
  });
});
