import { Database } from "bun:sqlite";
import type { ServerPushEvent, TurnUsage } from "@scuttle/contracts";
import { ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { readTurnById } from "../../src/services/turnQueries.ts";
import { type ActiveRun, launchTurnExecution } from "../../src/services/turnRunner.ts";
import { makeClaudeConfig, writeFakeScript } from "./fakeProvider.ts";

export const MODEL = "claude-opus-5-5";
export const threadId = ThreadId.make("thread-1");
export const turnId = TurnId.make("turn-1");

export const makeDb = (providerSessionId: string | null = "s1", cwd = "/p", path = ":memory:") => {
  const db = new Database(path, { create: true });
  applyScuttleMigrations(db);
  const at = new Date().toISOString();
  db.query(
    "INSERT INTO projects (id, name, path, created_at, updated_at) VALUES ('p1', 'p', '/p', ?1, ?1)",
  ).run(at);
  db.query(
    `INSERT INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id,
       provider_kind, model, status_json, provider_session_id, created_at, updated_at)
     VALUES (?1, 'p1', 'p', 't', 'local', 'main', ?2, 'claude', 'claude', ?3, '{"kind":"running"}', ?4, ?5, ?5)`,
  ).run(threadId, cwd, MODEL, providerSessionId, at);
  return db;
};

export const insertRunningTurn = (
  db: Database,
  saved: {
    readonly id?: TurnId;
    readonly seq?: number;
    readonly assistantMessage?: string;
    readonly usageJson?: TurnUsage;
    readonly turnTotals?: TurnUsage;
  },
) =>
  db
    .query(
      `INSERT INTO turns (id, thread_id, seq, user_message, status, started_at, model_selection_json, usage_json, cost_detail_json, assistant_message)
       VALUES (?1, ?2, ?3, 'go', 'running', ?4, ?5, ?6, ?7, ?8)`,
    )
    .run(
      saved.id ?? turnId,
      threadId,
      saved.seq ?? 1,
      new Date().toISOString(),
      JSON.stringify({ providerId: "claude", providerKind: "claude", model: MODEL }),
      saved.usageJson ? JSON.stringify(saved.usageJson) : null,
      saved.turnTotals ? JSON.stringify({ turnTotals: saved.turnTotals }) : null,
      saved.assistantMessage ?? "",
    );

export const baseline = (db: Database) =>
  db
    .query<
      { readonly cost_session_id: string | null; readonly cost_session_usd: number | null },
      [string]
    >("SELECT cost_session_id, cost_session_usd FROM threads WHERE id = ?")
    .get(threadId);

export const costRows = (db: Database, id: TurnId) => ({
  turn: db
    .query<{ readonly cost_usd: number }, [string]>("SELECT cost_usd FROM turns WHERE id = ?")
    .get(id)?.cost_usd,
  performance: db
    .query<{ readonly cost_usd: number }, [string]>(
      "SELECT cost_usd FROM model_performance_runs WHERE turn_id = ?",
    )
    .all(id)
    .map((row) => row.cost_usd),
});

/** Runs one turn through a fake Claude CLI that prints `lines` after reading the prompt. */
export const runFakeClaudeTurn = async (options: {
  readonly db: Database;
  readonly dir: string;
  readonly turnId: TurnId;
  readonly lines: ReadonlyArray<unknown>;
  /** Exits once the lines are printed, instead of waiting for stdin to close. */
  readonly exits?: boolean;
  readonly onRun?: (run: ActiveRun) => void;
  readonly onEvent?: (event: ServerPushEvent, abort: () => void) => void;
}) => {
  const { db, dir, lines, onEvent } = options;
  const stream = lines.map((line) => JSON.stringify(line)).join("\n");
  const script = writeFakeScript(
    dir,
    "fake-claude",
    `const rl = (await import("node:readline")).createInterface({ input: process.stdin });
       rl.once("line", () => {
         console.log(${JSON.stringify(stream)});
         ${options.exits ? "process.exit(0);" : ""}
       });`,
  );
  const eventBus = await Effect.runPromise(Effect.provide(EventBus.EventBus, EventBus.layer));
  const thread = readThreadById(db, threadId);
  if (!thread) throw new Error("Expected a running thread");

  const turn = readTurnById(db, options.turnId, thread.modelSelection);
  if (!turn) throw new Error("Expected a running turn");

  const activeRuns = new Map<string, ActiveRun>();
  if (onEvent) {
    eventBus.subscribe((event) =>
      onEvent(event, () => activeRuns.get(threadId)?.controller.abort()),
    );
  }

  launchTurnExecution(
    {
      db,
      eventBus,
      activeRuns,
      pendingApprovals: new Map(),
      updateThreadStatus: () => null,
      onProjectActivity: () => {},
      maxTurnMs: 3_000,
    },
    thread,
    turn,
    turn.userMessage,
    makeClaudeConfig(script),
  );
  const run = activeRuns.get(threadId);
  if (!run) throw new Error("Expected an active run");

  options.onRun?.(run);
  await run.donePromise;
};
