import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import * as NodeOS from "node:os";
import type {
  ActivityItem,
  AssistantAttachment,
  PendingApproval,
  Thread,
  ThreadStatus,
  ThreadTurn,
  TurnStatus,
  TurnUsage,
} from "@scuttle/contracts";
import type { ThreadId, TurnId } from "@scuttle/shared/ids";
import { readAssistantAttachments } from "./assistantAttachments.ts";
import { rewriteImageTargets } from "./assistantImageIngest.ts";
import { localImageRoots } from "./localImagePaths.ts";
import { type SaveUploadInput, tryReadStoredAttachment } from "./AttachmentService.ts";
import { readAgentByPrimaryThreadId } from "./agent/agentStore.ts";
import { readDelegationByChildThreadId } from "./agent/agentWorkStore.ts";
import { readThreadById } from "./threadStore.ts";
import { deriveThreadTitle } from "./threadTitle.ts";
import {
  readCompletedUserTitleTurns,
  readTurnChildren,
  steeringFields,
  updateTurnOutcomeRow,
} from "./turnQueries.ts";
import { userNoteOf } from "./turnUserNote.ts";
import type { ActiveRun, TurnRunnerDeps } from "./turnRunner.ts";
import type { HarnessEvent } from "../providers/types.ts";

export function turnFinishReason(
  run: ActiveRun,
  status: Exclude<TurnStatus, "running">,
  timeout: boolean,
) {
  if (status === "completed") return "completed";
  if (status === "failed") return timeout ? "time_limit" : "turn_error";
  if (run.superseded) return "superseded";
  if (run.parked !== undefined) return "run_limit";
  return run.controller.signal.aborted ? "aborted" : "provider_interrupted";
}

/** Keeps a private answer out of the transcript and holds it for the sender. */
export const collectPrivateAnswer = () => {
  let answer = "";
  return {
    text: () => answer,
    unfinished: (status: TurnStatus, run: ActiveRun) =>
      status === "interrupted" || run.superseded === true,
    take: (event: HarnessEvent) => {
      if (event.kind !== "assistant.delta" && event.kind !== "assistant.replace") return false;
      answer = event.kind === "assistant.delta" ? answer + event.text : event.text;
      return true;
    },
  };
};

const ACTIVITY_COLUMNS =
  "id, turn_id, thread_id, seq, kind, label, active_label, detail, status, started_at, completed_at, duration_ms";
const ACTIVITY_PLACEHOLDERS = "?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?";

const activityValues = (seq: number, item: ActivityItem): Array<string | number | null> => [
  item.id,
  item.turnId,
  item.threadId,
  seq,
  item.kind,
  item.label,
  item.activeLabel,
  item.detail ?? null,
  item.status,
  item.startedAt,
  item.completedAt ?? null,
  item.durationMs ?? null,
];

const createActivityStatements = (db: Database) => ({
  insert: db.query(
    `INSERT INTO activities (${ACTIVITY_COLUMNS}) VALUES (${ACTIVITY_PLACEHOLDERS})`,
  ),
  upsert: db.query(
    `INSERT OR REPLACE INTO activities (${ACTIVITY_COLUMNS}) VALUES (${ACTIVITY_PLACEHOLDERS})`,
  ),
  update: db.query(
    "UPDATE activities SET status = ?, label = ?, active_label = ?, detail = ?, completed_at = ?, duration_ms = ? WHERE id = ?",
  ),
});

// A settlement writes every buffered activity row on one connection, so its statements are
// prepared once instead of once per row.
type ActivityStatements = ReturnType<typeof createActivityStatements>;
const activityStatements = new WeakMap<Database, ActivityStatements>();

const statementsFor = (db: Database): ActivityStatements => {
  let statements = activityStatements.get(db);
  if (statements === undefined) {
    statements = createActivityStatements(db);
    activityStatements.set(db, statements);
  }
  return statements;
};

export const insertActivityRow = (db: Database, seq: number, item: ActivityItem): void => {
  statementsFor(db).insert.run(...activityValues(seq, item));
};

/** Writes a whole activity row even when a retried settlement already inserted it. */
export const upsertActivityRow = (db: Database, seq: number, item: ActivityItem): void => {
  statementsFor(db).upsert.run(...activityValues(seq, item));
};

export const updateActivityRow = (db: Database, item: ActivityItem): void => {
  statementsFor(db).update.run(
    item.status,
    item.label,
    item.activeLabel,
    item.detail ?? null,
    item.completedAt ?? null,
    item.durationMs ?? null,
    item.id,
  );
};

export const insertApprovalRow = (
  db: Database,
  approval: PendingApproval,
  resolution?: { readonly selectedOptionId: string; readonly resolvedAt: string },
  followUpOwed = false,
): void => {
  db.query(
    `INSERT INTO approvals (id, thread_id, turn_id, kind, title, description, command, options_json, questions_json, status, selected_option_id, answers_json, dismissed, created_at, resolved_at, assistant_message_offset, follow_up_owed, policy_json, budget_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, ?, ?, ?, ?, ?, ?)`,
  ).run(
    approval.id,
    approval.threadId,
    approval.turnId,
    approval.kind,
    approval.title,
    approval.description ?? null,
    approval.command ?? null,
    JSON.stringify(approval.options),
    approval.questions ? JSON.stringify(approval.questions) : null,
    resolution ? "resolved" : approval.status,
    resolution?.selectedOptionId ?? null,
    approval.createdAt,
    resolution?.resolvedAt ?? null,
    approval.assistantMessageOffset ?? null,
    followUpOwed ? 1 : 0,
    approval.policy ? JSON.stringify(approval.policy) : null,
    approval.budget ? JSON.stringify(approval.budget) : null,
  );
};

export const persistFirstUserTurnTitle = (
  db: Database,
  threadId: ThreadId,
  titleAtLaunch: string,
): Thread | null => {
  try {
    if (readAgentByPrimaryThreadId(db, threadId) !== null) return null;
    if (readDelegationByChildThreadId(db, threadId)?.key !== undefined) return null;
    const userTurns = readCompletedUserTitleTurns(db, threadId, 2);
    if (userTurns.length !== 1) return null;
    const current = readThreadById(db, threadId);
    if (current?.title !== titleAtLaunch) return null;
    const nextTitle = deriveThreadTitle(userTurns);
    if (nextTitle.length === 0 || nextTitle === current.title) return null;
    db.query("UPDATE threads SET title = ?, updated_at = ? WHERE id = ?").run(
      nextTitle,
      new Date().toISOString(),
      threadId,
    );
    return readThreadById(db, threadId);
  } catch {
    return null;
  }
};

const findStoredCopy = (
  db: Database,
  attachments: ReadonlyArray<AssistantAttachment>,
  image: SaveUploadInput,
): string | undefined => {
  const match = attachments.find(
    (attachment) =>
      attachment.sizeBytes === image.bytes.byteLength &&
      Buffer.compare(
        tryReadStoredAttachment(db, attachment.id)?.bytes ?? new Uint8Array(),
        image.bytes,
      ) === 0,
  );
  return match === undefined ? undefined : `/api/attachments/${match.id}`;
};

// Never blocks settlement: a reply whose images cannot be stored keeps its original text.
export const ingestReplyImages = async (
  deps: Pick<TurnRunnerDeps, "db" | "ingestImages" | "dataDir">,
  thread: Thread,
  turnId: TurnId,
  finalMessage: string,
  report: string | undefined,
): Promise<{ finalMessage: string; report: string | undefined }> => {
  const { db, ingestImages } = deps;
  if (ingestImages === undefined || !finalMessage.includes("![")) return { finalMessage, report };
  try {
    const projectPath = db
      .query<{ readonly path: string }, [string]>("SELECT path FROM projects WHERE id = ?")
      .get(thread.projectId)?.path;
    const { markdown, replacements } = await ingestImages({
      markdown: finalMessage,
      cwd: thread.cwd,
      roots: localImageRoots({
        cwd: thread.cwd,
        worktreePath: thread.worktreePath,
        projectPath,
        dataDir: deps.dataDir,
        homeDir: NodeOS.homedir(),
        tmpDir: NodeOS.tmpdir(),
      }),
      findStored: (image) => findStoredCopy(db, readAssistantAttachments(db, turnId), image),
    });
    return {
      finalMessage: markdown,
      report: report === undefined ? undefined : rewriteImageTargets(report, replacements),
    };
  } catch {
    return { finalMessage, report };
  }
};

/** The project's one-line summary of a turn. A wake-up that said nothing has none. */
export const turnActivitySummary = (turn: ThreadTurn, reply: string): string =>
  reply.trim() || (turn.origin === "system" ? "" : turn.userMessage);

export const persistSettledTurn = (
  db: Database,
  turnEpoch: number,
  turn: ThreadTurn,
  outcome: {
    readonly status: TurnStatus;
    readonly finalMessage: string;
    readonly thinkingText: string;
    readonly completedAt: string;
    readonly durationMs: number;
    readonly costUsd?: number | undefined;
    readonly usage?: TurnUsage | undefined;
    readonly finalizedUsage: TurnUsage | undefined;
    readonly errorMessage?: string | undefined;
    readonly finalReport?: string | undefined;
    readonly nextStatus?: ThreadStatus | undefined;
  },
): ThreadTurn => {
  const assistantAttachments = readAssistantAttachments(db, turn.id);
  const settled: ThreadTurn = {
    ...turn,
    ...steeringFields(
      db
        .query<{ steering_json: string | null }, [string]>(
          "SELECT steering_json FROM turns WHERE id=?",
        )
        .get(turn.id)?.steering_json,
    ),
    assistantMessage: outcome.finalMessage,
    thinkingText: outcome.thinkingText,
    status: outcome.status,
    ...userNoteOf({
      origin: turn.origin,
      status: outcome.status,
      assistantMessage: outcome.finalMessage,
    }),
    completedAt: outcome.completedAt,
    durationMs: outcome.durationMs,
    ...(outcome.costUsd !== undefined && outcome.costUsd > 0 ? { costUsd: outcome.costUsd } : {}),
    ...omitUndefined({ usage: outcome.finalizedUsage, error: outcome.errorMessage }),
    ...(assistantAttachments.length > 0 ? { assistantAttachments } : {}),
    ...readTurnChildren(db, turn.id),
  };
  updateTurnOutcomeRow(db, turn.threadId, turnEpoch, settled, {
    lastUsage: outcome.usage,
    finalReport: outcome.finalReport,
    nextStatus: outcome.nextStatus,
  });
  return settled;
};
