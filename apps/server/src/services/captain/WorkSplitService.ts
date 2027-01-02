import { publicFinalReport } from "../turnQueries.ts";
import {
  CreateSideChatRequest,
  ForkThreadRequest,
  SpawnSubagentRequest,
  SubagentRun,
  TurnMessageVersion,
} from "@scuttle/contracts";
import { MessageVersionId, SubagentRunId, ThreadId, type TurnId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { SqliteDatabase } from "../../persistence/Sqlite.ts";
import { EventBus } from "../EventBus.ts";
import { insertThreadRow, readThreadById, readTurnById } from "../threadStore.ts";
import { attempt, invalid } from "./captainError.ts";

const targetSchema = Schema.Struct({
  cwd: Schema.NonEmptyString,
  branch: Schema.NonEmptyString,
  worktreePath: Schema.NonEmptyString,
});
const runColumns = `id,root_thread_id AS rootThreadId,parent_thread_id AS parentThreadId,child_thread_id AS childThreadId,
 depth,dotted_path AS dottedPath,mode,title,status,summary,created_at AS createdAt,completed_at AS completedAt`;
const versionColumns =
  "id,thread_id AS threadId,turn_id AS turnId,version,content,created_at AS createdAt";
const decodeRun = Schema.decodeUnknownSync(SubagentRun);
const decodeVersion = Schema.decodeUnknownSync(TurnMessageVersion);
const turnFields = `seq,origin,session_epoch,user_message,assistant_message,thinking_text,status,started_at,completed_at,
 duration_ms,cost_usd,usage_json,error,model_selection_json,attachments_json,cost_detail_json,assistant_attachments_json,prompt_chips_json`;
const make = Effect.gen(function* () {
  const { db } = yield* SqliteDatabase;
  const bus = yield* EventBus;
  const thread = (id: ThreadId) => readThreadById(db, id) ?? invalid("Thread not found.");
  const split = (
    parentThreadId: ThreadId,
    input: CreateSideChatRequest,
    fork?: { kind: ForkThreadRequest["kind"]; target: typeof targetSchema.Type },
    id = ThreadId.make(crypto.randomUUID()),
  ) => {
    const child = db.transaction(() => {
      const parent = thread(parentThreadId);

      const splitKind = fork?.kind ?? "side_chat";
      const target = fork?.target;
      const now = new Date().toISOString();
      const seq = input.sourceTurnId
        ? (db
            .query<{ seq: number }, [string, string]>(
              "SELECT seq FROM turns WHERE id=? AND thread_id=?",
            )
            .get(input.sourceTurnId, parentThreadId)?.seq ??
          invalid("Turn not found in parent thread."))
        : Number.MAX_SAFE_INTEGER;
      let summary = input.sourceTurnId ? null : parent.activeSummary;
      if (!summary && splitKind !== "fork") {
        summary = db
          .query<{ user_message: string; assistant_message: string }, [string, number]>(
            `SELECT user_message,assistant_message FROM turns WHERE thread_id=? AND seq<=? ORDER BY seq DESC LIMIT 12`,
          )
          .all(parentThreadId, seq)
          .reverse()
          .map((t) => "User: " + t.user_message + "\nAssistant: " + t.assistant_message)
          .join("\n")
          .slice(-24000);
      }
      const context = [summary, input.selectedText].filter(Boolean).join("\n\n") || null;
      db.query(`INSERT INTO threads(id,project_id,project_name,title,runtime,branch,worktree_path,cwd,provider_id,provider_kind,model,effort,
 runtime_mode,interaction_mode,status_json,active_summary,compact_at_tokens,environment_id,environment_name,split_kind,parent_thread_id,created_at,updated_at)
 SELECT ?,project_id,project_name,?,?,?,?,?,provider_id,provider_kind,model,effort,runtime_mode,interaction_mode,'{"kind":"idle"}',?,
 compact_at_tokens,environment_id,environment_name,?,id,?,? FROM threads WHERE id=?`).run(
        id,
        input.title ?? (fork ? "Fork of " : "Side chat · ") + parent.title,
        target ? "worktree" : parent.runtime,
        target?.branch ?? parent.branch,
        target?.worktreePath ?? parent.worktreePath ?? null,
        target?.cwd ?? parent.cwd,
        context,
        splitKind,
        now,
        now,
        parentThreadId,
      );
      if (splitKind === "fork") {
        db.query(`INSERT INTO turns(id,thread_id,${turnFields},final_report)
 SELECT lower(hex(randomblob(16))),?,${turnFields},${publicFinalReport} FROM turns WHERE thread_id=? AND seq<=? ORDER BY seq`).run(
          id,
          parentThreadId,
          seq,
        );
      }
      return { ...thread(id), parentThreadId, splitKind } as const;
    })();
    bus.publishSync({ kind: "thread.upserted", thread: child });
    return child;
  };
  const notify = (run: SubagentRun) => {
    if (run.status === "running")
      bus.publishSync({ kind: "thread.upserted", thread: thread(run.childThreadId) });
    bus.publishSync({ kind: "subagents.changed", threadId: run.rootThreadId });
    return run;
  };
  const spawnSubagentRecord = Effect.fn("WorkSplitService.spawnSubagentRecord")(
    (parent: ThreadId, input: SpawnSubagentRequest, existing?: ThreadId) =>
      attempt(() =>
        notify(
          db.transaction(() => {
            const a = Schema.decodeUnknownSync(SpawnSubagentRequest)(input);
            const child = existing ?? ThreadId.make(crypto.randomUUID());
            const isAncestor = db
              .query(`WITH RECURSIVE ancestors(id) AS (
              SELECT ? UNION SELECT t.parent_thread_id FROM threads t JOIN ancestors a ON a.id=t.id
              WHERE t.parent_thread_id IS NOT NULL
            ) SELECT 1 FROM ancestors WHERE id=?`)
              .get(parent, child);
            if (
              isAncestor ||
              db
                .query("SELECT 1 FROM subagent_runs WHERE child_thread_id=? OR parent_thread_id=?")
                .get(child, child)
            )
              invalid("Invalid subagent child.");
            const row = db
              .query(`SELECT ${runColumns} FROM subagent_runs WHERE child_thread_id=?`)
              .get(parent);
            const ancestor = row ? decodeRun(row) : null;
            const root = ancestor?.rootThreadId ?? parent;
            const depth = (ancestor?.depth ?? 0) + 1;
            if (depth > (a.maxDepth ?? 3)) invalid("Maximum subagent depth exceeded.");
            const source = thread(parent);
            if (!existing)
              insertThreadRow(db, {
                ...source,
                id: child,
                title: a.title,
                modelSelection: a.modelSelection ?? source.modelSelection,
                runtimeMode: a.mode === "read" ? "approval-required" : source.runtimeMode,
                interactionMode: a.mode === "read" ? "plan" : source.interactionMode,
                status: { kind: "idle" },
                now: new Date().toISOString(),
              });
            const prefix = ancestor ? ancestor.dottedPath + "." : "";
            const last = db
              .query<{ n: number }, [number, string]>(
                "SELECT coalesce(max(cast(substr(dotted_path,?) AS INTEGER)),0) AS n FROM subagent_runs WHERE parent_thread_id=?",
              )
              .get(prefix.length + 1, parent);
            const path = prefix + ((last?.n ?? 0) + 1);
            if (
              !db
                .query(
                  "UPDATE threads SET split_kind='subagent',captain_thread_id=?,parent_thread_id=? WHERE id=? AND (parent_thread_id IS NULL OR parent_thread_id=?)",
                )
                .run(
                  source.captain ? parent : (source.captainThreadId ?? null),
                  parent,
                  child,
                  parent,
                ).changes
            )
              invalid("Invalid child thread.");
            return decodeRun(
              db
                .query(`INSERT INTO subagent_runs(id,root_thread_id,parent_thread_id,child_thread_id,depth,dotted_path,mode,title,status,created_at)
 VALUES(?,?,?,?,?,?,?,?,'running',?) RETURNING ${runColumns}`)
                .get(
                  SubagentRunId.make(crypto.randomUUID()),
                  root,
                  parent,
                  child,
                  depth,
                  path,
                  a.mode,
                  a.title,
                  new Date().toISOString(),
                ),
            );
          })(),
        ),
      ),
  );
  const completeSubagentRun = Effect.fn("WorkSplitService.completeSubagentRun")(
    (id: SubagentRunId, status: Exclude<SubagentRun["status"], "running">, summary?: string) =>
      attempt(() => {
        const final = Schema.decodeUnknownSync(
          Schema.Literals(["completed", "failed", "canceled"]),
        )(status);
        const row = db
          .query(
            `UPDATE subagent_runs SET status=?,summary=?,completed_at=? WHERE id=? AND status='running' RETURNING ${runColumns}`,
          )
          .get(final, summary ?? null, new Date().toISOString(), id);
        return notify(decodeRun(row ?? invalid("Running subagent not found.")));
      }),
  );
  const unsubscribe = bus.subscribe((event) => {
    if (event.kind !== "turn.upserted" || event.turn.status === "running") return;
    const { threadId, status, assistantMessage, error } = event.turn;
    const row = db
      .query(
        `UPDATE subagent_runs SET status=?,summary=?,completed_at=? WHERE child_thread_id=? AND status='running' RETURNING ${runColumns}`,
      )
      .get(
        status === "interrupted" ? "canceled" : status,
        error ?? assistantMessage.slice(-2000),
        new Date().toISOString(),
        threadId,
      );
    if (row) notify(decodeRun(row));
  });
  yield* Effect.addFinalizer(() => Effect.sync(unsubscribe));
  const recordMessageVersion = Effect.fn("WorkSplitService.recordMessageVersion")(
    (threadId: ThreadId, turnId: TurnId, userMessage: string) =>
      attempt(() => {
        const result = db.transaction(() => {
          const old = db
            .query<{ user_message: string; started_at: string; version: number }, [string, string]>(
              `SELECT user_message,started_at,coalesce((SELECT max(version) FROM thread_message_versions WHERE turn_id=turns.id),0) AS version FROM turns WHERE id=? AND thread_id=?`,
            )
            .get(turnId, threadId);
          if (!old) invalid("Turn not found in thread.");
          const insert = (version: number, content: string, at: string) =>
            decodeVersion(
              db
                .query(
                  `INSERT INTO thread_message_versions(id,thread_id,turn_id,version,content,created_at) VALUES(?,?,?,?,?,?) RETURNING ${versionColumns}`,
                )
                .get(
                  MessageVersionId.make(crypto.randomUUID()),
                  threadId,
                  turnId,
                  version,
                  content,
                  at,
                ),
            );
          let previous = old.version;
          if (!previous && old.user_message !== userMessage) {
            previous = insert(1, old.user_message, old.started_at).version;
          }
          const version = insert(previous + 1, userMessage, new Date().toISOString());
          db.query("UPDATE turns SET user_message=? WHERE id=? AND thread_id=?").run(
            userMessage,
            turnId,
            threadId,
          );
          return { version, turn: readTurnById(db, turnId, thread(threadId).modelSelection) };
        })();
        if (result.turn) bus.publishSync({ kind: "turn.upserted", turn: result.turn });
        return result.version;
      }),
  );
  return {
    createSideChat: Effect.fn("WorkSplitService.createSideChat")(
      (id: ThreadId, input: CreateSideChatRequest) =>
        attempt(() => split(id, Schema.decodeUnknownSync(CreateSideChatRequest)(input))),
    ),
    createForkRecord: Effect.fn("WorkSplitService.createForkRecord")(
      (
        id: ThreadId,
        input: ForkThreadRequest,
        target: typeof targetSchema.Type,
        child?: ThreadId,
      ) =>
        attempt(() => {
          const a = Schema.decodeUnknownSync(ForkThreadRequest)(input);
          return split(
            id,
            a,
            {
              kind: a.kind,
              target: Schema.decodeUnknownSync(targetSchema)(target),
            },
            child,
          );
        }),
    ),
    spawnSubagentRecord,
    completeSubagentRun,
    recordMessageVersion,
    listSubagentRuns: Effect.fn("WorkSplitService.listSubagentRuns")((id: ThreadId) =>
      attempt(() =>
        db
          .query(
            `SELECT ${runColumns} FROM subagent_runs WHERE root_thread_id=? ORDER BY created_at,rowid`,
          )
          .all(id)
          .map((row) => decodeRun(row)),
      ),
    ),
    listMessageVersions: Effect.fn("WorkSplitService.listMessageVersions")((id: TurnId) =>
      attempt(() =>
        db
          .query(
            `SELECT ${versionColumns} FROM thread_message_versions WHERE turn_id=? ORDER BY version`,
          )
          .all(id)
          .map((row) => decodeVersion(row)),
      ),
    ),
  };
});
export class WorkSplitService extends Context.Service<
  WorkSplitService,
  Effect.Success<typeof make>
>()("scuttle/server/WorkSplitService") {}
export const layer = Layer.effect(WorkSplitService, make);
