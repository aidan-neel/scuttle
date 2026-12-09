import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { ThreadId } from "@scuttle/shared/ids";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { LiveTurnBuffer } from "../../src/services/liveTurnBuffer.ts";
import { searchThreadsInDb } from "../../src/services/threadSearch.ts";

const THREADS = 40;
const TURNS_PER_THREAD = 50;
const FLUSHES = 20;
const BOOT_BUDGET_MS = 250;
const FLUSH_BUDGET_MS = 25;
const SEARCH_BUDGET_MS = 150;

const NOW = "2026-12-09T10:00:00.000Z";
const MODEL_JSON = JSON.stringify({
  providerId: "claude",
  providerKind: "claude",
  model: "claude-opus-5-5",
});

const assistantReply = (thread: number, turn: number) =>
  [
    `## Thread ${thread} turn ${turn}: drain the outbox`,
    "The sync worker batches thread, issue and settings writes, retries a failed batch with backoff, and records every attempt so a reader can trace why a write landed late.",
    "- Keep each retry in its original order.\n- Park a batch that keeps failing until the next reconnect.\n- Log the attempt count with the batch id.",
    "```ts\nconst drained = await outbox.drain({ maxBatch: 64, backoffMs: [250, 1000, 4000] });\n```",
    `Turn marker quill${thread}x${turn} closes the reply.`,
  ].join("\n\n");

const seed = (db: Database) => {
  db.query(
    `INSERT INTO projects (id, name, path, is_git_repo, default_branch, created_at, updated_at)
     VALUES ('proj', 'Scuttle', '/tmp/scuttle', 1, 'main', ?, ?)`,
  ).run(NOW, NOW);
  const thread = db.query(
    `INSERT INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model, status_json, created_at, updated_at)
     VALUES (?, 'proj', 'Scuttle', ?, 'local', 'main', '/tmp/scuttle', 'claude', 'claude', 'claude-opus-5-5', '{"kind":"idle"}', ?, ?)`,
  );
  const turn = db.query(
    `INSERT INTO turns (id, thread_id, seq, user_message, assistant_message, status, started_at, completed_at, model_selection_json)
     VALUES (?, ?, ?, ?, ?, 'completed', ?, ?, ?)`,
  );
  db.transaction(() => {
    for (let t = 0; t < THREADS; t += 1) {
      thread.run(`thread-${t}`, `Outbox sync ${t}`, NOW, NOW);
      for (let s = 0; s < TURNS_PER_THREAD; s += 1) {
        const prompt = `Plan step ${s} for **thread ${t}**: retry the failed batch and explain the backoff.`;
        turn.run(
          `turn-${t}-${s}`,
          `thread-${t}`,
          s,
          prompt,
          assistantReply(t, s),
          NOW,
          NOW,
          MODEL_JSON,
        );
      }
    }
  })();
};

/** Runs synchronous work and reports how late a timer queued just before it fired: the event-loop stall. */
const measureStall = async (work: () => void) => {
  const queued = performance.now();
  const fired = new Promise<number>((resolve) => {
    setTimeout(() => resolve(performance.now()), 0);
  });
  work();
  return (await fired) - queued;
};

const round = (ms: number) => Math.round(ms * 10) / 10;

describe("event-loop budget on a seeded 2,000-turn database", () => {
  let dir = "";
  let db: Database;
  const report: Record<string, number> = {};

  beforeAll(() => {
    dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-event-loop-"));
    const path = NodePath.join(dir, "scuttle.db");
    const seeding = new Database(path);
    seeding.run("PRAGMA journal_mode = WAL;");
    seeding.run("PRAGMA foreign_keys = ON;");
    applyScuttleMigrations(seeding);
    seed(seeding);
    seeding.close();
    db = new Database(path);
    db.run("PRAGMA journal_mode = WAL;");
    db.run("PRAGMA foreign_keys = ON;");
  });

  afterAll(() => {
    db.close();
    NodeFS.rmSync(dir, { recursive: true, force: true });
    process.stdout.write(`event-loop budget (ms): ${JSON.stringify(report)}\n`);
  });

  test(`boot migrations on an existing database stall the loop under ${BOOT_BUDGET_MS}ms`, async () => {
    const stall = await measureStall(() => applyScuttleMigrations(db));
    report.boot = round(stall);

    const indexed = db
      .query<{ readonly n: number }, []>("SELECT COUNT(*) AS n FROM turns_fts")
      .get()?.n;
    expect(indexed).toBe(THREADS * TURNS_PER_THREAD);
    expect(stall).toBeLessThan(BOOT_BUDGET_MS);
  });

  test(`each streaming flush stalls the loop under ${FLUSH_BUDGET_MS}ms`, async () => {
    const buffer = new LiveTurnBuffer(db, 60_000);
    const turnId = `turn-${THREADS - 1}-${TURNS_PER_THREAD - 1}`;
    const stalls: number[] = [];
    let text = "";
    for (let i = 0; i < FLUSHES; i += 1) {
      text += `Streaming chunk ${i} explains the outbox backoff in **markdown**.\n`;
      buffer.update(turnId, text, "");
      stalls.push(await measureStall(() => buffer.flush(turnId)));
    }
    buffer.dispose();
    report.flushMax = round(Math.max(...stalls));
    report.flushMean = round(stalls.reduce((a, b) => a + b, 0) / stalls.length);

    const stored = db
      .query<{ readonly assistant_message: string }, [string]>(
        "SELECT assistant_message FROM turns WHERE id = ?",
      )
      .get(turnId)?.assistant_message;
    expect(stored).toBe(text);
    expect(Math.max(...stalls)).toBeLessThan(FLUSH_BUDGET_MS);
  });

  test(`thread search stalls the loop under ${SEARCH_BUDGET_MS}ms`, async () => {
    const stall = await measureStall(() => searchThreadsInDb(db, "outbox backoff"));
    report.search = round(stall);

    expect(searchThreadsInDb(db, "outbox backoff").matches.length).toBeGreaterThan(0);
    expect(searchThreadsInDb(db, "quill7x12").matches[0]?.threadId).toBe(ThreadId.make("thread-7"));
    expect(stall).toBeLessThan(SEARCH_BUDGET_MS);
  });
});
