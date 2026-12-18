import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { ThreadId } from "@scuttle/shared/ids";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { buildStaticAssetCache, serveStaticFile } from "../../src/staticAssets.ts";
import { matchesSubscribeFilter, subscriptionThreads } from "../../src/wsEventBatcher.ts";
import { LiveTurnBuffer, Transcript } from "../../src/services/liveTurnBuffer.ts";
import { outboxDelay } from "../../src/services/environment/remote/remoteOutbox.ts";
import { sampleInterval } from "../../src/services/resources/sampler.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const dirs = useTempDirs();

test("current schema boots read-only and schema drift restores background indexes", () => {
  using db = new Database(":memory:");
  applyScuttleMigrations(db);
  db.run("PRAGMA query_only=ON");
  expect(applyScuttleMigrations(db)).toBe(false);
  db.run("PRAGMA query_only=OFF");
  db.run("DROP INDEX idx_remote_outbox_due");
  applyScuttleMigrations(db);
  for (const index of [
    "idx_remote_outbox_due",
    "idx_remote_requests_kind_created",
    "idx_github_issue_sync_due",
    "idx_attachments_created",
    "idx_agent_delegations_environment_status",
  ]) {
    expect(
      db.query("SELECT name FROM sqlite_schema WHERE type='index' AND name=?").get(index),
    ).toEqual({ name: index });
  }
});

test("static manifest is built once at first request", async () => {
  const dir = dirs.make("scuttle-lazy-");
  const cache = buildStaticAssetCache(dir)!;
  await Bun.write(join(dir, "index.html"), "first");
  expect(await (await serveStaticFile(cache, "/", null))?.text()).toBe("first");
  await Bun.write(join(dir, "index.html"), "second");
  expect(await (await serveStaticFile(cache, "/route", null))?.text()).toBe("first");
});

test("subscription membership is cached per filter", () => {
  const threadId = ThreadId.make("t");
  const filter = { kind: "workers", threadIds: [threadId] } as const;
  const ids = subscriptionThreads(filter);
  expect(matchesSubscribeFilter(filter, { kind: "thread.deleted", threadId })).toBe(true);
  expect(subscriptionThreads(filter)).toBe(ids);
  expect(
    matchesSubscribeFilter({ ...filter, threadIds: [] }, { kind: "thread.deleted", threadId }),
  ).toBe(false);
});

test("chunks retain UTF-16 offsets across reads and SQLite flushes", () => {
  using db = new Database(":memory:");
  db.run(
    "CREATE TABLE turns(id TEXT,assistant_message TEXT,thinking_text TEXT); INSERT INTO turns VALUES('t','','')",
  );
  const buffer = new LiveTurnBuffer(db);
  const text = new Transcript();
  for (let i = 0; i < 5000; i++) text.append("??");
  buffer.update("t", text, "");
  expect(buffer.assistantMessageLength("t")).toBe(10000);
  buffer.flush("t");
  text.append("!");
  buffer.update("t", text, "thinking");
  buffer.dispose();
  expect(db.query("SELECT * FROM turns").get()).toEqual({
    id: "t",
    assistant_message: "??".repeat(5000) + "!",
    thinking_text: "thinking",
  });
});

test("empty outbox and idle resource watcher back off", () => {
  using db = new Database(":memory:");
  applyScuttleMigrations(db);
  expect(outboxDelay(db)).toBe(30000);
  db.run(
    "INSERT INTO remote_outbox(id,environment_id,kind,remote_id,next_attempt_at,created_at) VALUES('i','e','cancel','r','2020-01-01','2020-01-01')",
  );
  expect(outboxDelay(db)).toBe(1000);
  const idle = {
    sampledAt: 0,
    available: 1,
    cpuUsed: 0,
    activeWorkers: 0,
    server: { rssBytes: 0, cpuPercent: 0 },
    browserPid: null,
    preview: null,
    workers: null,
  };
  expect(sampleInterval(idle, 10000)).toBe(60000);
  expect(sampleInterval({ ...idle, browserPid: 123 }, 10000)).toBe(10000);
  expect(sampleInterval({ ...idle, activeWorkers: 1 }, 10000)).toBe(10000);
});
