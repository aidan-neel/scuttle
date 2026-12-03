import type { Database } from "bun:sqlite";
import * as NodeOS from "node:os";
import type {
  ActivityItem,
  AssistantAttachment,
  ModelPerfRun,
  PendingApproval,
  RecordMeasuredRunInput,
  Thread,
  ThreadTurn,
  TurnStatus,
  TurnUsage,
} from "@scuttle/contracts";
import type { ThreadId, TurnId } from "@scuttle/shared/ids";
import { readAssistantAttachments } from "./assistantAttachments.ts";
import { rewriteImageTargets } from "./assistantImageIngest.ts";
import { type SaveUploadInput, tryReadStoredAttachment } from "./AttachmentService.ts";
import type * as EventBus from "./EventBus.ts";
import { readAgentByPrimaryThreadId } from "./agent/agentStore.ts";
import { readDelegationByChildThreadId } from "./agent/agentWorkStore.ts";
import { readThreadById } from "./threadStore.ts";
import { deriveThreadTitle, shouldRefreshThreadTitle } from "./threadTitle.ts";
import {
  readCompletedTurnCount,
  readRecentCompletedTitleTurns,
  readTurnChildren,
  readTurnFinalReport,
  updateTurnOutcomeRow,
} from "./turnQueries.ts";
import type { TurnRunnerDeps } from "./turnRunner.ts";

export const insertActivityRow = (db: Database, seq: number, item: ActivityItem): void => {
  db.query(
    `INSERT INTO activities (id, turn_id, thread_id, seq, kind, label, active_label, detail, status, started_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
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
  );
};

export const updateActivityRow = (db: Database, item: ActivityItem): void => {
  db.query(
    "UPDATE activities SET status = ?, label = ?, active_label = ?, detail = ?, completed_at = ?, duration_ms = ? WHERE id = ?",
  ).run(
    item.status,
    item.label,
    item.activeLabel,
    item.detail ?? null,
    item.completedAt ?? null,
    item.durationMs ?? null,
    item.id,
  );
};

export const finishActivityRow = (db: Database, item: ActivityItem): void => {
  db.query("UPDATE activities SET status = ?, completed_at = ?, duration_ms = ? WHERE id = ?").run(
    item.status,
    item.completedAt ?? null,
    item.durationMs ?? 0,
    item.id,
  );
};

export const insertApprovalRow = (db: Database, approval: PendingApproval): void => {
  db.query(
    `INSERT INTO approvals (id, thread_id, turn_id, kind, title, description, command, options_json, questions_json, status, selected_option_id, answers_json, dismissed, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 0, ?)`,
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
    approval.status,
    approval.createdAt,
  );
};

export const refreshThreadTitleOnSettle = (
  db: Database,
  eventBus: EventBus.EventBus["Service"],
  threadId: ThreadId,
): void => {
  try {
    if (readAgentByPrimaryThreadId(db, threadId) !== null) return;
    if (readDelegationByChildThreadId(db, threadId)?.key !== undefined) return;
    if (!shouldRefreshThreadTitle(readCompletedTurnCount(db, threadId))) return;
    const current = readThreadById(db, threadId);
    if (!current) return;
    const nextTitle = deriveThreadTitle(readRecentCompletedTitleTurns(db, threadId, 3));
    if (nextTitle.length === 0 || nextTitle === current.title) return;
    db.query("UPDATE threads SET title = ?, updated_at = ? WHERE id = ?").run(
      nextTitle,
      new Date().toISOString(),
      threadId,
    );
    const refreshed = readThreadById(db, threadId);
    if (refreshed) eventBus.publishSync({ kind: "thread.upserted", thread: refreshed });
  } catch {
    return;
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
  deps: Pick<TurnRunnerDeps, "db" | "ingestImages">,
  thread: Thread,
  turnId: TurnId,
  finalMessage: string,
): Promise<string> => {
  const { db, ingestImages } = deps;
  if (ingestImages === undefined || !finalMessage.includes("![")) return finalMessage;
  try {
    const projectPath = db
      .query<{ readonly path: string }, [string]>("SELECT path FROM projects WHERE id = ?")
      .get(thread.projectId)?.path;
    const { markdown, replacements } = await ingestImages({
      markdown: finalMessage,
      cwd: thread.cwd,
      roots: [thread.cwd, ...(projectPath ? [projectPath] : []), NodeOS.tmpdir()],
      findStored: (image) => findStoredCopy(db, readAssistantAttachments(db, turnId), image),
    });
    const report = readTurnFinalReport(db, turnId);
    if (report !== undefined && replacements.size > 0) {
      db.query("UPDATE turns SET final_report = ? WHERE id = ?").run(
        rewriteImageTargets(report, replacements),
        turnId,
      );
    }
    return markdown;
  } catch {
    return finalMessage;
  }
};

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
    readonly costUsd?: number;
    readonly usage?: TurnUsage;
    readonly errorMessage?: string;
  },
): ThreadTurn => {
  const assistantAttachments = readAssistantAttachments(db, turn.id);
  const settled: ThreadTurn = {
    ...turn,
    assistantMessage: outcome.finalMessage,
    thinkingText: outcome.thinkingText,
    status: outcome.status,
    completedAt: outcome.completedAt,
    durationMs: outcome.durationMs,
    ...(outcome.costUsd !== undefined && outcome.costUsd > 0 ? { costUsd: outcome.costUsd } : {}),
    ...(outcome.usage ? { usage: outcome.usage } : {}),
    ...(outcome.errorMessage !== undefined ? { error: outcome.errorMessage } : {}),
    ...(assistantAttachments.length > 0 ? { assistantAttachments } : {}),
    ...readTurnChildren(db, turn.id),
  };
  updateTurnOutcomeRow(db, turn.threadId, turnEpoch, settled);
  return settled;
};

// Stores the provider's final message (without mid-turn narration) and returns the per-turn cost.
export const emitMeasuredTurnPerformance = async (input: {
  readonly recordPerformance:
    | ((payload: RecordMeasuredRunInput) => Promise<ModelPerfRun | null>)
    | undefined;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly isClosed: () => boolean;
  readonly thread: Thread;
  readonly turnId: TurnId;
  readonly durationMs: number;
  readonly metrics: {
    readonly costUsd?: number;
    readonly usage?: TurnUsage;
    readonly perfUsage?: TurnUsage;
    readonly firstTokenMs?: number;
  };
  readonly fallbackFirstTokenMs: number | undefined;
}): Promise<void> => {
  if (!input.recordPerformance || input.isClosed()) return;
  const usage = input.metrics.perfUsage ?? input.metrics.usage;
  const firstTokenMs = input.metrics.firstTokenMs ?? input.fallbackFirstTokenMs;
  const costUsd = input.metrics.costUsd;
  try {
    const run = await input.recordPerformance({
      providerId: input.thread.modelSelection.providerId,
      model: input.thread.modelSelection.model,
      ...(input.thread.modelSelection.effort !== undefined
        ? { effort: input.thread.modelSelection.effort }
        : {}),
      threadId: input.thread.id,
      turnId: input.turnId,
      durationMs: input.durationMs,
      ...(firstTokenMs !== undefined ? { firstTokenMs } : {}),
      ...(usage !== undefined
        ? { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens }
        : {}),
      ...(usage?.cacheReadTokens !== undefined ? { cacheReadTokens: usage.cacheReadTokens } : {}),
      ...(costUsd !== undefined && costUsd > 0 ? { costUsd } : {}),
    });
    if (run && !input.isClosed()) input.eventBus.publishSync({ kind: "perf.recorded", run });
  } catch {
    // Never block turn settlement on telemetry persistence.
  }
};
