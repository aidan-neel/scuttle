import { describe, expect, test } from "bun:test";
import { CloudStatus } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import {
  activeSyncScope,
  createSyncQueue,
  syncBadge,
  watchCloudRefresh,
} from "../../../src/components/settings/cloudAutoSync.ts";

const decodeStatus = Schema.decodeUnknownSync(CloudStatus);

const SIGNED_OUT = decodeStatus({
  cloudUrl: "https://api.usescuttle.com",
  account: { kind: "signed-out" },
  sync: { enabled: true, version: null, lastSyncedAt: null },
  telemetry: { enabled: true, blockedBy: null },
});

const SIGNED_IN = decodeStatus({
  ...SIGNED_OUT,
  account: {
    kind: "signed-in",
    signedInAt: "2026-12-06T10:00:00Z",
    user: {
      id: "u_1",
      login: "octocat",
      name: null,
      avatarUrl: null,
      createdAt: "2026-12-01T00:00:00Z",
    },
  },
  sync: { enabled: true, version: 4, lastSyncedAt: "2026-12-06T11:58:00Z" },
});

const withSync = (sync: Partial<CloudStatus["sync"]>): CloudStatus => ({
  ...SIGNED_IN,
  sync: { ...SIGNED_IN.sync, ...sync },
});

const deferred = () => {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });

  return { promise, resolve };
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("refreshes remote preferences at startup, on focus and on reconnect until sign-out", () => {
  const events = new EventTarget();
  let refreshes = 0;
  const stop = watchCloudRefresh(events, () => {
    refreshes += 1;
  });
  expect(refreshes).toBe(1);
  events.dispatchEvent(new Event("focus"));
  events.dispatchEvent(new Event("online"));
  expect(refreshes).toBe(3);

  stop();
  events.dispatchEvent(new Event("focus"));
  events.dispatchEvent(new Event("online"));
  expect(refreshes).toBe(3);
});

describe("createSyncQueue", () => {
  test("never runs two jobs at once and runs only the newest job requested mid-run", async () => {
    const queue = createSyncQueue();
    const first = deferred();
    const log: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const job = (name: string, wait?: Promise<void>) => async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      log.push(name);
      await wait;
      inFlight--;
    };

    queue.request(job("start", first.promise));
    queue.request(job("change 1"));
    queue.request(job("change 2"));
    await settle();
    expect(log).toEqual(["start"]);

    first.resolve();
    await settle();
    expect(log).toEqual(["start", "change 2"]);
    expect(maxInFlight).toBe(1);
  });

  test("drops a waiting job when the pending queue is cleared", async () => {
    const queue = createSyncQueue();
    const first = deferred();
    const log: string[] = [];

    queue.request(async () => {
      log.push("start");
      await first.promise;
    });
    queue.request(async () => {
      log.push("after sign-out");
    });
    queue.clearPending();
    first.resolve();
    await settle();

    expect(log).toEqual(["start"]);
  });

  test("starts a new job right away once the queue is idle again", async () => {
    const queue = createSyncQueue();
    const log: string[] = [];

    queue.request(async () => {
      log.push("one");
    });
    await settle();
    queue.request(async () => {
      log.push("two");
    });
    await settle();

    expect(log).toEqual(["one", "two"]);
  });
});

describe("activeSyncScope", () => {
  test("is the cloud and account only while signed in with sync on", () => {
    expect(activeSyncScope({ kind: "ready", status: SIGNED_IN })).toEqual({
      cloudUrl: "https://api.usescuttle.com",
      userId: "u_1",
    });
    expect(activeSyncScope({ kind: "ready", status: withSync({ enabled: false }) })).toBeNull();
    expect(activeSyncScope({ kind: "ready", status: SIGNED_OUT })).toBeNull();
    expect(activeSyncScope({ kind: "loading" })).toBeNull();
  });
});

describe("syncBadge", () => {
  const now = Date.parse("2026-12-06T12:00:00Z");
  const idle = { phase: "idle" } as const;

  test("shows a green badge with how long ago settings synced", () => {
    expect(syncBadge(SIGNED_IN, idle, now)).toEqual({
      kind: "synced",
      tone: "success",
      label: "Synced 2m ago",
    });
    expect(syncBadge(withSync({ version: null, lastSyncedAt: null }), idle, now)).toEqual({
      kind: "pending",
      tone: "neutral",
      label: "Not synced yet",
    });
  });

  test("shows a run in progress and a red badge when a run failed", () => {
    expect(syncBadge(SIGNED_IN, { phase: "syncing" }, now)).toEqual({
      kind: "syncing",
      tone: "neutral",
      label: "Syncing…",
    });
    expect(syncBadge(SIGNED_IN, { phase: "failed", message: "Cloud is down." }, now)).toEqual({
      kind: "failed",
      tone: "danger",
      label: "Error",
    });
  });

  test("reads Sync off when signed out or when sync is off, even mid-run", () => {
    expect(syncBadge(SIGNED_OUT, idle, now).label).toBe("Sync off");
    expect(syncBadge(withSync({ enabled: false }), { phase: "syncing" }, now).label).toBe(
      "Sync off",
    );
  });
});
