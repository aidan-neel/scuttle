import { routingJson } from "./turnRouting.ts";
import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import {
  type EditQueuedTurnInput,
  type InteractionMode,
  ModelSelection,
  type PromptChips,
  type QueuedTurn,
  type QueuedTurnStatus,
  type RuntimeMode,
  type ThreadAttachment,
  type TurnRouting,
  type TurnOrigin,
} from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import {
  INTERACTION_MODES,
  lookupEnum,
  parsePromptChips,
  parseThreadAttachments,
  promptChipsJson,
  RUNTIME_MODES,
  safeJsonParse,
  TURN_ORIGINS,
} from "./rowDecoders.ts";

interface QueuedTurnRow {
  readonly id: string;
  readonly thread_id: string;
  readonly prompt: string;
  readonly attachments_json: string | null;
  readonly prompt_chips_json: string | null;
  readonly model_selection_json: string | null;
  readonly runtime_mode: string | null;
  readonly interaction_mode: string | null;
  readonly origin: string | null;
  readonly position: number;
  readonly status: string;
  readonly created_at: string;
  readonly updated_at: string;
}

const QUEUED_STATUSES = {
  queued: "queued",
  promoted: "promoted",
  canceled: "canceled",
} as const satisfies Record<QueuedTurnStatus, QueuedTurnStatus>;

const decodeModelSelection = Schema.decodeUnknownOption(ModelSelection);

const rowToQueuedTurn = (row: QueuedTurnRow): QueuedTurn => {
  const attachments = parseThreadAttachments(row.attachments_json);
  const promptChips = parsePromptChips(row.prompt_chips_json);
  const msOpt = row.model_selection_json
    ? decodeModelSelection(safeJsonParse(row.model_selection_json))
    : null;
  const runtimeMode = lookupEnum(RUNTIME_MODES, row.runtime_mode);
  const interactionMode = lookupEnum(INTERACTION_MODES, row.interaction_mode);
  const origin = lookupEnum(TURN_ORIGINS, row.origin);
  return {
    id: row.id,
    threadId: ThreadId.make(row.thread_id),
    prompt: row.prompt,
    ...(attachments.length > 0 ? { attachments: [...attachments] } : {}),
    ...(promptChips.length > 0 ? { promptChips } : {}),
    ...(msOpt && msOpt._tag === "Some" ? { modelSelection: msOpt.value } : {}),
    ...omitUndefined({ runtimeMode, interactionMode, origin }),
    position: row.position,
    status: lookupEnum(QUEUED_STATUSES, row.status) ?? "queued",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

export const hasQueuedTurns = (db: Database, threadId: ThreadId): boolean =>
  db
    .query<{ readonly present: number }, [string]>(
      "SELECT 1 AS present FROM queued_turns WHERE thread_id = ? AND status = 'queued' LIMIT 1",
    )
    .get(threadId) !== null;

export const listQueuedTurnsByThread = (
  db: Database,
  threadId: ThreadId,
): ReadonlyArray<QueuedTurn> =>
  db
    .query<QueuedTurnRow, [string]>(
      "SELECT * FROM queued_turns WHERE thread_id = ? AND status = 'queued' ORDER BY position ASC, created_at ASC, rowid ASC",
    )
    .all(threadId)
    .map(rowToQueuedTurn);

export const readQueuedTurnById = (
  db: Database,
  threadId: ThreadId,
  queuedId: string,
): QueuedTurn | null => {
  const row = db
    .query<QueuedTurnRow, [string, string]>(
      "SELECT * FROM queued_turns WHERE id = ? AND thread_id = ? AND status = 'queued'",
    )
    .get(queuedId, threadId);
  return row ? rowToQueuedTurn(row) : null;
};

export const enqueueTurn = (
  db: Database,
  input: {
    readonly id?: string;
    readonly routing?: TurnRouting;
    readonly threadId: ThreadId;
    readonly prompt: string;
    readonly attachments?: ReadonlyArray<ThreadAttachment>;
    readonly promptChips?: PromptChips;
    readonly modelSelection?: ModelSelection;
    readonly runtimeMode?: RuntimeMode;
    readonly interactionMode?: InteractionMode;
    readonly origin?: TurnOrigin;
  },
): QueuedTurn => {
  const now = new Date().toISOString();
  const id = input.id ?? crypto.randomUUID();
  const attachmentsJson =
    input.attachments && input.attachments.length > 0 ? JSON.stringify(input.attachments) : null;
  const modelSelectionJson = input.modelSelection ? JSON.stringify(input.modelSelection) : null;
  return db.transaction(() => {
    const position =
      db
        .query<{ readonly next_pos: number }, [string]>(
          "SELECT COALESCE(MAX(position), -1) + 1 AS next_pos FROM queued_turns WHERE thread_id = ? AND status = 'queued'",
        )
        .get(input.threadId)?.next_pos ?? 0;
    db.query(
      `INSERT INTO queued_turns
         (id, thread_id, prompt, attachments_json, prompt_chips_json, model_selection_json, runtime_mode, interaction_mode, origin, position, status, created_at, updated_at, routing_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?)`,
    ).run(
      id,
      input.threadId,
      input.prompt,
      attachmentsJson,
      promptChipsJson(input.promptChips),
      modelSelectionJson,
      input.runtimeMode ?? null,
      input.interactionMode ?? null,
      input.origin ?? null,
      position,
      now,
      now,
      routingJson(input.routing),
    );
    const row = db
      .query<QueuedTurnRow, [string]>("SELECT * FROM queued_turns WHERE id = ?")
      .get(id);
    if (!row) throw new Error(`Failed to read inserted queued turn "${id}".`);
    return rowToQueuedTurn(row);
  })();
};

export const editQueuedTurnRow = (
  db: Database,
  threadId: ThreadId,
  queuedId: string,
  input: EditQueuedTurnInput,
): QueuedTurn | null => {
  const existing = readQueuedTurnById(db, threadId, queuedId);
  if (!existing || existing.origin === "agent" || existing.id.startsWith("resume:")) return null;
  const nextAtt = input.attachments !== undefined ? input.attachments : existing.attachments;
  const attachmentsJson = nextAtt && nextAtt.length > 0 ? JSON.stringify(nextAtt) : null;
  const chipsJson =
    input.prompt === existing.prompt && input.attachments === undefined
      ? promptChipsJson(existing.promptChips)
      : null;
  db.query(
    "UPDATE queued_turns SET prompt = ?, attachments_json = ?, prompt_chips_json = ?, updated_at = ? WHERE id = ? AND thread_id = ? AND status = 'queued'",
  ).run(input.prompt, attachmentsJson, chipsJson, new Date().toISOString(), queuedId, threadId);
  return readQueuedTurnById(db, threadId, queuedId);
};

export const cancelQueuedTurnRow = (db: Database, threadId: ThreadId, queuedId: string): boolean =>
  db
    .query(
      "UPDATE queued_turns SET status = 'canceled', updated_at = ? WHERE id = ? AND thread_id = ? AND status = 'queued'",
    )
    .run(new Date().toISOString(), queuedId, threadId).changes > 0;

/** Cancels every queued message the user did not write. Returns how many there were. */
export const cancelAutomatedQueuedTurns = (db: Database, threadId: ThreadId): number =>
  db
    .query(
      "UPDATE queued_turns SET status = 'canceled', updated_at = ? WHERE thread_id = ? AND status = 'queued' AND origin IS NOT NULL AND origin != 'user'",
    )
    .run(new Date().toISOString(), threadId).changes;

export const claimQueuedTurn = (db: Database, threadId: ThreadId, queuedId: string): void => {
  const claimed = db
    .query(
      "UPDATE queued_turns SET status = 'promoted', updated_at = ? WHERE id = ? AND thread_id = ? AND status = 'queued'",
    )
    .run(new Date().toISOString(), queuedId, threadId);
  if (claimed.changes === 0)
    throw new Error("The message left the queue before it could start. Send it again.");
};

export const moveQueuedTurnToFront = (
  db: Database,
  threadId: ThreadId,
  queuedId: string,
): QueuedTurn | null => {
  const now = new Date().toISOString();
  return db.transaction(() => {
    if (!readQueuedTurnById(db, threadId, queuedId)) return null;
    db.query(
      "UPDATE queued_turns SET position = position + 1, updated_at = ? WHERE thread_id = ? AND status = 'queued' AND id != ?",
    ).run(now, threadId, queuedId);
    db.query(
      "UPDATE queued_turns SET position = 0, updated_at = ? WHERE id = ? AND thread_id = ? AND status = 'queued'",
    ).run(now, queuedId, threadId);
    return readQueuedTurnById(db, threadId, queuedId);
  })();
};
