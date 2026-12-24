import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import {
  type ActivityItem,
  type ActivityKind,
  type ActivityStatus,
  ApprovalOption,
  type ModelSelection,
  type PendingApproval,
  type Thread,
  type ThreadStatus,
  type ThreadTurn,
  type TurnOrigin,
  type TurnStatus,
  UserInputAnswers,
  UserInputQuestion,
} from "@scuttle/contracts";
import { ActivityId, ApprovalId, ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { parseAssistantAttachments } from "./assistantAttachments.ts";
import {
  lookupEnum,
  parseModelSelection,
  parsePromptChips,
  parseThreadAttachments,
  promptChipsJson,
  parseTurnUsage,
  safeJsonParse,
  TURN_ORIGINS,
} from "./rowDecoders.ts";
import type { TitleTurn } from "./threadTitle.ts";
import { userNoteOf } from "./turnUserNote.ts";

export interface TurnRow {
  readonly id: string;
  readonly thread_id: string;
  readonly seq: number;
  readonly origin: string;
  readonly session_epoch?: number | null;
  readonly user_message: string;
  readonly assistant_message: string;
  readonly thinking_text: string;
  readonly status: string;
  readonly started_at: string;
  readonly completed_at: string | null;
  readonly duration_ms: number | null;
  readonly cost_usd: number;
  readonly usage_json?: string | null;
  readonly assistant_attachments_json?: string | null;
  readonly attachments_json?: string | null;
  readonly prompt_chips_json?: string | null;
  readonly error: string | null;
  readonly model_selection_json: string;
  readonly answers_worker?: number;
}

export interface ActivityRow {
  readonly id: string;
  readonly turn_id: string;
  readonly thread_id: string;
  readonly seq: number;
  readonly kind: string;
  readonly label: string;
  readonly active_label: string;
  readonly detail: string | null;
  readonly status: string;
  readonly started_at: string;
  readonly completed_at: string | null;
  readonly duration_ms: number | null;
}

export interface ApprovalRow {
  readonly id: string;
  readonly thread_id: string;
  readonly turn_id: string;
  readonly kind: string;
  readonly title: string;
  readonly description: string | null;
  readonly command: string | null;
  readonly options_json: string;
  readonly questions_json?: string | null;
  readonly assistant_message_offset: number | null;
  readonly status: string;
  readonly selected_option_id: string | null;
  readonly answers_json?: string | null;
  readonly dismissed?: number | null;
  readonly created_at: string;
}

/** Scuttle started the turn itself, so it must not interrupt a run or bypass automation policy. */
export const isAutomatedOrigin = (origin: TurnOrigin | undefined): boolean =>
  origin === "system" || origin === "bounce" || origin === "checkin";

// Bounce turns stored before the "bounce" origin existed are "system" rows linked to a question.
export const SELECT_TURN = `SELECT t.*, t.origin = 'system' AND EXISTS (
    SELECT 1 FROM agent_delegation_questions q
    WHERE q.parent_thread_id = t.thread_id AND q.parent_turn_id = t.id
  ) AS answers_worker
  FROM turns t`;

const TURN_STATUSES = {
  running: "running",
  completed: "completed",
  failed: "failed",
  interrupted: "interrupted",
} as const satisfies Record<TurnStatus, TurnStatus>;

const ACTIVITY_KINDS = {
  thinking: "thinking",
  command: "command",
  file: "file",
  search: "search",
  tool: "tool",
  compaction: "compaction",
  error: "error",
} as const satisfies Record<ActivityKind, ActivityKind>;

const ACTIVITY_STATUSES = {
  running: "running",
  completed: "completed",
  failed: "failed",
} as const satisfies Record<ActivityStatus, ActivityStatus>;

const decodeApprovalOptions = Schema.decodeUnknownOption(Schema.Array(ApprovalOption));
const decodeUserInputQuestions = Schema.decodeUnknownOption(Schema.Array(UserInputQuestion));
const decodeUserInputAnswers = Schema.decodeUnknownOption(UserInputAnswers);

export const rowToActivity = (row: ActivityRow): ActivityItem => ({
  id: ActivityId.make(row.id),
  turnId: TurnId.make(row.turn_id),
  threadId: ThreadId.make(row.thread_id),
  kind: lookupEnum(ACTIVITY_KINDS, row.kind) ?? "tool",
  label: row.label,
  activeLabel: row.active_label,
  ...(row.detail ? { detail: row.detail } : {}),
  status: lookupEnum(ACTIVITY_STATUSES, row.status) ?? "completed",
  startedAt: row.started_at,
  ...omitUndefined({
    completedAt: row.completed_at || undefined,
    durationMs: row.duration_ms ?? undefined,
  }),
});

export const rowToApproval = (row: ApprovalRow): PendingApproval => {
  const optionsOpt = decodeApprovalOptions(safeJsonParse(row.options_json));
  const questionsOpt = row.questions_json
    ? decodeUserInputQuestions(safeJsonParse(row.questions_json))
    : null;
  const answersOpt = row.answers_json
    ? decodeUserInputAnswers(safeJsonParse(row.answers_json))
    : null;
  return {
    id: ApprovalId.make(row.id),
    threadId: ThreadId.make(row.thread_id),
    turnId: TurnId.make(row.turn_id),
    kind: row.kind === "question" ? "question" : "permission",
    title: row.title,
    ...omitUndefined({
      assistantMessageOffset: row.assistant_message_offset ?? undefined,
      description: row.description || undefined,
      command: row.command || undefined,
    }),
    options: optionsOpt._tag === "Some" ? [...optionsOpt.value] : [],
    ...(questionsOpt && questionsOpt._tag === "Some" ? { questions: [...questionsOpt.value] } : {}),
    status: row.status === "resolved" ? "resolved" : "pending",
    ...(row.selected_option_id ? { selectedOptionId: row.selected_option_id } : {}),
    ...(answersOpt && answersOpt._tag === "Some" ? { answers: answersOpt.value } : {}),
    ...(row.dismissed === 1 ? { dismissed: true } : {}),
    createdAt: row.created_at,
  };
};

export const rowToTurn = (
  row: TurnRow,
  fallbackModelSelection: ModelSelection,
  activities: ActivityItem[],
  approvals: PendingApproval[],
  preparsedModelSelection?: ModelSelection,
): ThreadTurn => {
  const origin = row.answers_worker === 1 ? "bounce" : lookupEnum(TURN_ORIGINS, row.origin);
  const status = lookupEnum(TURN_STATUSES, row.status) ?? "completed";
  const modelSelection =
    preparsedModelSelection ??
    parseModelSelection(row.model_selection_json, fallbackModelSelection);
  const usage = parseTurnUsage(row.usage_json);
  const assistantAttachments = parseAssistantAttachments(row.assistant_attachments_json);
  const attachments = parseThreadAttachments(row.attachments_json);
  const promptChips = parsePromptChips(row.prompt_chips_json);

  return {
    id: TurnId.make(row.id),
    threadId: ThreadId.make(row.thread_id),
    ...(origin !== undefined && origin !== "user" ? { origin } : {}),
    ...(typeof row.session_epoch === "number" ? { sessionEpoch: row.session_epoch } : {}),
    userMessage: row.user_message,
    ...(promptChips.length > 0 ? { promptChips } : {}),
    assistantMessage: row.assistant_message,
    ...userNoteOf({ origin, status, assistantMessage: row.assistant_message }),
    thinkingText: row.thinking_text,
    status,
    startedAt: row.started_at,
    ...omitUndefined({
      completedAt: row.completed_at || undefined,
      durationMs: row.duration_ms ?? undefined,
    }),
    ...(row.cost_usd > 0 ? { costUsd: row.cost_usd } : {}),
    ...omitUndefined({ usage, error: row.error || undefined }),
    modelSelection,
    ...(assistantAttachments.length > 0 ? { assistantAttachments } : {}),
    activities,
    approvals,
    ...(attachments.length > 0 ? { attachments: [...attachments] } : {}),
  };
};

export const groupByTurn = <Row extends { readonly turn_id: string }, Item>(
  rows: ReadonlyArray<Row>,
  toItem: (row: Row) => Item,
): Map<string, Item[]> => {
  const grouped = new Map<string, Item[]>();
  for (const row of rows) {
    const items = grouped.get(row.turn_id);
    if (items) items.push(toItem(row));
    else grouped.set(row.turn_id, [toItem(row)]);
  }
  return grouped;
};

const placeholders = (count: number): string => Array.from({ length: count }, () => "?").join(", ");

export interface RecentTurnWindow {
  readonly turns: ReadonlyArray<ThreadTurn>;
  readonly toolActivityCounts: ReadonlyMap<string, number>;
}

export const toolActivityCountsFor = (
  db: Database,
  turnIds: ReadonlyArray<string>,
): ReadonlyMap<string, number> => {
  const inTurns = placeholders(turnIds.length);
  const rows = db
    .query<{ readonly turn_id: string; readonly n: number }, string[]>(
      `SELECT turn_id, COUNT(*) AS n FROM activities
       WHERE turn_id IN (${inTurns}) AND kind != 'thinking'
       GROUP BY turn_id`,
    )
    .all(...turnIds);
  return new Map(rows.map((row) => [row.turn_id, row.n]));
};

export const decodeTurnRows = (
  turnRows: ReadonlyArray<TurnRow>,
  fallbackModelSelection: ModelSelection,
  activitiesByTurn: ReadonlyMap<string, ActivityItem[]>,
  approvalsByTurn: ReadonlyMap<string, PendingApproval[]>,
): ThreadTurn[] => {
  let lastJson: string | null = null;
  let lastSelection = fallbackModelSelection;
  return turnRows.map((row) => {
    let modelSelection: ModelSelection;
    if (row.model_selection_json === lastJson) {
      modelSelection = lastSelection;
    } else {
      modelSelection = parseModelSelection(row.model_selection_json, fallbackModelSelection);
      lastJson = row.model_selection_json;
      lastSelection = modelSelection;
    }
    return rowToTurn(
      row,
      fallbackModelSelection,
      activitiesByTurn.get(row.id) ?? [],
      approvalsByTurn.get(row.id) ?? [],
      modelSelection,
    );
  });
};

/** Reads only the newest turns of a thread, so a long thread never loads whole. */
export const readRecentTurnsForThread = (
  db: Database,
  thread: Thread,
  turnLimit: number,
  includeActivities: boolean,
): RecentTurnWindow => {
  const limit = Math.max(1, Math.trunc(turnLimit));
  const turnRows = db
    .query<TurnRow, [string, number]>(
      `${SELECT_TURN} WHERE t.thread_id = ? ORDER BY t.seq DESC LIMIT ?`,
    )
    .all(thread.id, limit)
    .toReversed();
  if (turnRows.length === 0) return { turns: [], toolActivityCounts: new Map() };

  const turnIds = turnRows.map((row) => row.id);
  const inTurns = placeholders(turnIds.length);
  const activitiesByTurn = includeActivities
    ? groupByTurn(
        db
          .query<ActivityRow, string[]>(
            `SELECT * FROM activities WHERE turn_id IN (${inTurns}) ORDER BY seq ASC`,
          )
          .all(...turnIds),
        rowToActivity,
      )
    : new Map<string, ActivityItem[]>();
  const approvalsByTurn = groupByTurn(
    db
      .query<ApprovalRow, string[]>(
        `SELECT * FROM approvals WHERE turn_id IN (${inTurns}) ORDER BY created_at ASC`,
      )
      .all(...turnIds),
    rowToApproval,
  );

  return {
    turns: decodeTurnRows(turnRows, thread.modelSelection, activitiesByTurn, approvalsByTurn),
    toolActivityCounts: includeActivities ? new Map() : toolActivityCountsFor(db, turnIds),
  };
};

export const readTurnsForThread = (db: Database, thread: Thread): ReadonlyArray<ThreadTurn> => {
  const turnRows = db
    .query<TurnRow, [string]>(`${SELECT_TURN} WHERE t.thread_id = ? ORDER BY t.seq ASC`)
    .all(thread.id);
  const activityRows = db
    .query<ActivityRow, [string]>("SELECT * FROM activities WHERE thread_id = ? ORDER BY seq ASC")
    .all(thread.id);
  const approvalRows = db
    .query<ApprovalRow, [string]>(
      "SELECT * FROM approvals WHERE thread_id = ? ORDER BY created_at ASC",
    )
    .all(thread.id);

  return decodeTurnRows(
    turnRows,
    thread.modelSelection,
    groupByTurn(activityRows, rowToActivity),
    groupByTurn(approvalRows, rowToApproval),
  );
};

export const readTurnChildren = (
  db: Database,
  turnId: string,
): { readonly activities: ActivityItem[]; readonly approvals: PendingApproval[] } => {
  const activityRows = db
    .query<ActivityRow, [string]>("SELECT * FROM activities WHERE turn_id = ? ORDER BY seq ASC")
    .all(turnId);
  const approvalRows = db
    .query<ApprovalRow, [string]>(
      "SELECT * FROM approvals WHERE turn_id = ? ORDER BY created_at ASC",
    )
    .all(turnId);
  return {
    activities: activityRows.map(rowToActivity),
    approvals: approvalRows.map(rowToApproval),
  };
};

export const readTurnById = (
  db: Database,
  turnId: string,
  fallbackModelSelection: ModelSelection,
): ThreadTurn | null => {
  const row = db.query<TurnRow, [string]>(`${SELECT_TURN} WHERE t.id = ?`).get(turnId);
  if (!row) return null;
  const { activities, approvals } = readTurnChildren(db, turnId);
  return rowToTurn(row, fallbackModelSelection, activities, approvals);
};

export const readApprovalById = (db: Database, approvalId: string): PendingApproval | null => {
  const row = db
    .query<ApprovalRow, [string]>("SELECT * FROM approvals WHERE id = ?")
    .get(approvalId);
  return row ? rowToApproval(row) : null;
};

export const readTurnStartedAt = (db: Database, turnId: string): string | null => {
  const row = db
    .query<{ readonly started_at: string }, [string]>("SELECT started_at FROM turns WHERE id = ?")
    .get(turnId);
  return row?.started_at ?? null;
};

export const readTurnFinalReport = (db: Database, turnId: string): string | undefined =>
  db
    .query<{ readonly final_report: string | null }, [string]>(
      "SELECT final_report FROM turns WHERE id = ?",
    )
    .get(turnId)?.final_report ?? undefined;

export const readCompletedUserTitleTurns = (
  db: Database,
  threadId: string,
  limit: number,
): ReadonlyArray<TitleTurn> => {
  const rows = db
    .query<{ readonly user_message: string; readonly assistant_message: string }, [string, number]>(
      "SELECT user_message, assistant_message FROM turns WHERE thread_id = ? AND status = 'completed' AND origin = 'user' ORDER BY seq ASC LIMIT ?",
    )
    .all(threadId, limit);
  return rows.map((row) => ({
    userMessage: row.user_message,
    assistantMessage: row.assistant_message,
  }));
};

export const readLatestTurnPrompt = (db: Database, threadId: string): string | null =>
  db
    .query<{ readonly user_message: string }, [string]>(
      "SELECT user_message FROM turns WHERE thread_id = ? ORDER BY seq DESC LIMIT 1",
    )
    .get(threadId)?.user_message ?? null;

export const hasCompletedTurnInEpoch = (
  db: Database,
  threadId: string,
  sessionEpoch: number,
): boolean => {
  const row = db
    .query<{ readonly present: number }, [string, number]>(
      "SELECT 1 AS present FROM turns WHERE thread_id = ? AND session_epoch = ? AND status = 'completed' LIMIT 1",
    )
    .get(threadId, sessionEpoch);
  return row !== null;
};

export const nextTurnSeq = (db: Database, threadId: string): number =>
  db
    .query<{ next_seq: number }, [string]>(
      "SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM turns WHERE thread_id = ?",
    )
    .get(threadId)?.next_seq ?? 1;

export const insertTurnRow = (db: Database, seq: number, turn: ThreadTurn): void => {
  const attachmentsJson =
    turn.attachments && turn.attachments.length > 0 ? JSON.stringify(turn.attachments) : null;
  db.query(
    `INSERT INTO turns
       (id, thread_id, seq, origin, session_epoch, user_message, assistant_message, thinking_text, status, started_at, model_selection_json, attachments_json, prompt_chips_json)
     VALUES (?, ?, ?, ?, ?, ?, '', '', 'running', ?, ?, ?, ?)`,
  ).run(
    turn.id,
    turn.threadId,
    seq,
    turn.origin ?? "user",
    turn.sessionEpoch ?? 0,
    turn.userMessage,
    turn.startedAt,
    JSON.stringify(turn.modelSelection),
    attachmentsJson,
    promptChipsJson(turn.promptChips),
  );
};

export const updateTurnOutcomeRow = (
  db: Database,
  threadId: string,
  turnEpoch: number,
  next: ThreadTurn,
  {
    lastUsage,
    finalReport,
    nextStatus,
  }: {
    readonly lastUsage: ThreadTurn["usage"];
    readonly finalReport?: string | undefined;
    readonly nextStatus?: ThreadStatus | undefined;
  } = { lastUsage: next.usage },
): void => {
  db.query(
    `UPDATE turns
     SET assistant_message = ?, thinking_text = ?, status = ?, completed_at = ?, duration_ms = ?, cost_usd = ?, error = ?, usage_json = ?,
         final_report = COALESCE(?, final_report)
     WHERE id = ?`,
  ).run(
    next.assistantMessage,
    next.thinkingText,
    next.status,
    next.completedAt ?? null,
    next.durationMs ?? null,
    next.costUsd ?? 0,
    next.error ?? null,
    next.usage ? JSON.stringify(next.usage) : null,
    finalReport ?? null,
    next.id,
  );
  const updatedAt = next.completedAt ?? new Date().toISOString();
  const statusJson = nextStatus ? JSON.stringify(nextStatus) : null;
  const usageJson = lastUsage ? JSON.stringify(lastUsage) : null;
  if (statusJson !== null || usageJson !== null) {
    db.query(
      `UPDATE threads
       SET status_json = COALESCE(?, status_json),
           last_usage_json = CASE WHEN ? IS NOT NULL AND session_epoch = ? THEN ? ELSE last_usage_json END,
           updated_at = ?
       WHERE id = ? AND (? IS NOT NULL OR session_epoch = ?)`,
    ).run(statusJson, usageJson, turnEpoch, usageJson, updatedAt, threadId, statusJson, turnEpoch);
  }
};
