import { Database } from "bun:sqlite";
import { afterAll, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { ServerPushEvent } from "@scuttle/contracts";
import { ActivityId, ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { applyScuttleMigrations } from "../src/persistence/migrations.ts";
import {
  bumpLiveThreadVersion,
  bumpResponseCacheMemoryVersion,
  cachedJsonResponse,
  type LiveScope,
  makeResponseCache,
} from "../src/responseCache.ts";
import * as EventBus from "../src/services/EventBus.ts";
import { removeDir } from "./support/removeDir.ts";

const NOTES_SCHEMA = "CREATE TABLE IF NOT EXISTS cache_notes (id INTEGER PRIMARY KEY, body TEXT)";
const tempDirs: Array<string> = [];

const memoryDb = (): Database => {
  const db = new Database(":memory:");
  applyScuttleMigrations(db);
  db.run(NOTES_SCHEMA);
  return db;
};

const fileDb = (): { readonly db: Database; readonly path: string } => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-response-cache-"));
  tempDirs.push(dir);
  const path = NodePath.join(dir, "cache.db");
  const db = new Database(path, { create: true });
  db.run("PRAGMA journal_mode = WAL;");
  db.run(NOTES_SCHEMA);
  return { db, path };
};

const countingProducer = () => {
  const counter = { calls: 0 };
  const produce = () =>
    Effect.sync(() => {
      counter.calls += 1;
      return Response.json({ threads: [counter.calls] });
    });
  return { counter, produce };
};

const storeJson = async (cache: ReturnType<typeof makeResponseCache>, key: string, body: string) =>
  await Effect.runPromise(cachedJsonResponse(cache, key, Effect.succeed(Response.json({ body }))));

afterAll(() => {
  for (const dir of tempDirs) removeDir(dir);
});

describe("response cache", () => {
  it("serves an identical body on a hit without running the producer again", async () => {
    const db = memoryDb();
    try {
      const cache = makeResponseCache(db);
      const { counter, produce } = countingProducer();

      const first = await Effect.runPromise(cachedJsonResponse(cache, "/api/workspace", produce()));
      const second = await Effect.runPromise(
        cachedJsonResponse(cache, "/api/workspace", produce()),
      );

      expect(counter.calls).toBe(1);
      expect(second.status).toBe(200);
      expect(second.headers.get("content-type")).toContain("application/json");
      expect(await second.text()).toBe(await first.text());
    } finally {
      db.close();
    }
  });

  it("invalidates immediately when the same connection writes", async () => {
    const db = memoryDb();
    try {
      const cache = makeResponseCache(db);
      const { counter, produce } = countingProducer();
      await Effect.runPromise(cachedJsonResponse(cache, "/api/providers", produce()));

      db.query("INSERT INTO cache_notes (body) VALUES (?)").run("changed");

      expect(cache.lookup("/api/providers")).toBeNull();
      await Effect.runPromise(cachedJsonResponse(cache, "/api/providers", produce()));
      expect(counter.calls).toBe(2);
    } finally {
      db.close();
    }
  });

  it("invalidates when another connection commits a write", async () => {
    const { db, path } = fileDb();
    const other = new Database(path);
    try {
      const cache = makeResponseCache(db);
      await storeJson(cache, "/api/threads/thread-1", "cached");
      expect(cache.lookup("/api/threads/thread-1")).not.toBeNull();

      other.query("INSERT INTO cache_notes (body) VALUES (?)").run("outside");

      expect(cache.lookup("/api/threads/thread-1")).toBeNull();
    } finally {
      other.close();
      db.close();
    }
  });

  it("invalidates when the event bus publishes", async () => {
    const db = memoryDb();
    try {
      const cache = makeResponseCache(db);
      const { produce } = countingProducer();
      const bus = await Effect.runPromise(
        Effect.flatMap(EventBus.EventBus, (service) => Effect.sync(() => service)).pipe(
          Effect.provide(EventBus.layer),
        ),
      );
      await Effect.runPromise(cachedJsonResponse(cache, "/api/workspace", produce()));
      expect(cache.lookup("/api/workspace")).not.toBeNull();

      bus.publishSync({ kind: "thread.deleted", threadId: ThreadId.make("thread-1") });

      expect(cache.lookup("/api/workspace")).toBeNull();
    } finally {
      db.close();
    }
  });

  describe("while a thread streams", () => {
    const streaming = ThreadId.make("thread-1");
    const scopes: Readonly<Record<string, LiveScope>> = {
      providers: { kind: "none" },
      workspace: { kind: "snapshot" },
      streamingThread: { kind: "thread", threadId: streaming },
      otherThread: { kind: "thread", threadId: "thread-2" },
      unscoped: { kind: "any" },
    };
    const keptAfter = async (event: ServerPushEvent): Promise<ReadonlyArray<string>> => {
      const db = memoryDb();
      try {
        const cache = makeResponseCache(db);
        const bus = await Effect.runPromise(
          Effect.provide(
            Effect.flatMap(EventBus.EventBus, (service) => Effect.succeed(service)),
            EventBus.layer,
          ),
        );
        for (const [key, live] of Object.entries(scopes)) {
          await Effect.runPromise(
            cachedJsonResponse(cache, key, countingProducer().produce(), { live }),
          );
        }

        bus.publishSync(event);

        return Object.keys(scopes).filter((key) => cache.lookup(key) !== null);
      } finally {
        db.close();
      }
    };

    it("drops only that thread's body on streamed text", async () => {
      const kept = await keptAfter({
        kind: "turn.delta",
        threadId: streaming,
        turnId: TurnId.make("turn-1"),
        channel: "assistant",
        delta: "hello",
      });

      expect(kept).toEqual(["providers", "workspace", "otherThread"]);
    });

    it("drops only that thread's body on an activity", async () => {
      const kept = await keptAfter({
        kind: "turn.activity",
        activity: {
          id: ActivityId.make("activity-1"),
          threadId: streaming,
          turnId: TurnId.make("turn-1"),
          kind: "command",
          label: "ls",
          activeLabel: "ls",
          status: "running",
          startedAt: "2026-11-26T00:00:00.000Z",
        },
      });

      expect(kept).toEqual(["providers", "workspace", "otherThread"]);
    });

    it("drops only the workspace snapshot on a new live step", async () => {
      const kept = await keptAfter({
        kind: "thread.live",
        live: {
          threadId: streaming,
          turnStartedAt: "2026-11-26T00:00:00.000Z",
          roundStartedAt: "2026-11-26T00:00:00.000Z",
          activity: { kind: "thinking", since: "2026-11-26T00:00:00.000Z" },
        },
      });

      expect(kept).toEqual(["providers", "streamingThread", "otherThread"]);
    });

    it("drops every body on a durable event", async () => {
      expect(await keptAfter({ kind: "thread.deleted", threadId: streaming })).toEqual([]);
    });
  });

  it("bounds streamed worker ids without reviving a cached pre-stream body", async () => {
    const db = memoryDb();
    try {
      bumpResponseCacheMemoryVersion();
      const cache = makeResponseCache(db);
      const live = { kind: "thread", threadId: "first-worker" } as const;
      await Effect.runPromise(
        cachedJsonResponse(cache, "detail", countingProducer().produce(), { live }),
      );
      bumpLiveThreadVersion(live.threadId);
      expect(cache.stamp(live)?.version.liveVersion).toBeGreaterThan(0);
      for (let i = 0; i < 1_024; i++) bumpLiveThreadVersion(`worker-${i}`);
      expect(cache.stamp(live)?.version.liveVersion).toBe(0);
      expect(cache.lookup("detail")).toBeNull();
    } finally {
      db.close();
    }
  });

  it("does not keep a body whose state changed while it was being built", async () => {
    const db = memoryDb();
    try {
      const cache = makeResponseCache(db);
      const racing = Effect.sync(() => {
        const response = Response.json({ threads: [] });
        bumpResponseCacheMemoryVersion();
        return response;
      });

      await Effect.runPromise(cachedJsonResponse(cache, "/api/workspace", racing));

      expect(cache.lookup("/api/workspace")).toBeNull();
    } finally {
      db.close();
    }
  });

  it("encodes a cached body once and serves the identical gzip bytes on later hits", async () => {
    const db = memoryDb();
    try {
      const cache = makeResponseCache(db);
      const key = "/api/workspace";
      const threads = Array.from({ length: 160 }, (_, index) => ({
        id: `thread-${index}`,
        title: "x".repeat(40),
      }));
      await storeJson(cache, key, JSON.stringify(threads));
      const uncompressed = cache.lookup(key);
      expect(uncompressed).not.toBeNull();
      const plain = await uncompressed!.text();
      expect(plain.length).toBeGreaterThan(4096);

      const gzipSpy = spyOn(Bun, "gzipSync");
      try {
        const first = cache.lookup(key, { gzip: true });
        const second = cache.lookup(key, { gzip: true });

        expect(first?.headers.get("content-encoding")).toBe("gzip");
        expect(second?.headers.get("content-encoding")).toBe("gzip");
        expect(first?.headers.get("vary")).toContain("Accept-Encoding");
        expect(second?.headers.get("vary")).toContain("Accept-Encoding");
        const firstBody = Bun.gunzipSync(new Uint8Array(await first!.arrayBuffer()));
        const secondBody = Bun.gunzipSync(new Uint8Array(await second!.arrayBuffer()));
        expect(new TextDecoder().decode(firstBody)).toBe(plain);
        expect(new TextDecoder().decode(secondBody)).toBe(plain);
        expect(gzipSpy).toHaveBeenCalledTimes(1);
      } finally {
        gzipSpy.mockRestore();
      }

      db.query("INSERT INTO cache_notes (body) VALUES (?)").run("changed");
      expect(cache.lookup(key, { gzip: true })).toBeNull();

      await storeJson(cache, key, JSON.stringify(threads));
      expect(cache.lookup(key, { gzip: true })).not.toBeNull();
      bumpResponseCacheMemoryVersion();
      expect(cache.lookup(key, { gzip: true })).toBeNull();
    } finally {
      db.close();
    }
  });

  it("leaves a cached body below the gzip threshold uncompressed", async () => {
    const db = memoryDb();
    try {
      const cache = makeResponseCache(db);
      await storeJson(cache, "/api/small", "tiny");

      expect(
        cache.lookup("/api/small", { gzip: true })?.headers.get("content-encoding"),
      ).toBeNull();
    } finally {
      db.close();
    }
  });

  it("evicts the least recently used entries once the entry cap is reached", async () => {
    const db = memoryDb();
    try {
      const cache = makeResponseCache(db, { maxEntries: 2, maxTotalBytes: 1_024 });
      await storeJson(cache, "a", "a");
      await storeJson(cache, "b", "b");
      expect(cache.lookup("a")).not.toBeNull();

      await storeJson(cache, "c", "c");

      expect(cache.lookup("b")).toBeNull();
      expect(cache.lookup("a")).not.toBeNull();
      expect(cache.lookup("c")).not.toBeNull();
    } finally {
      db.close();
    }
  });

  it("keeps total cached bytes capped by dropping older entries", async () => {
    const db = memoryDb();
    try {
      const body = "x".repeat(400);
      const cache = makeResponseCache(db, { maxEntries: 24, maxTotalBytes: 900 });
      await storeJson(cache, "a", body);
      await storeJson(cache, "b", body);

      await storeJson(cache, "c", body);

      expect(cache.lookup("a")).toBeNull();
      expect(cache.lookup("b")).not.toBeNull();
      expect(cache.lookup("c")).not.toBeNull();
    } finally {
      db.close();
    }
  });

  it("never caches environment proxy paths", async () => {
    const db = memoryDb();
    try {
      const cache = makeResponseCache(db);
      const { counter, produce } = countingProducer();
      const key = "/api/environments/env_b/proxy/api/workspace";

      await Effect.runPromise(cachedJsonResponse(cache, key, produce()));
      await Effect.runPromise(cachedJsonResponse(cache, key, produce()));

      expect(counter.calls).toBe(2);
      expect(cache.lookup(key)).toBeNull();
    } finally {
      db.close();
    }
  });
});
