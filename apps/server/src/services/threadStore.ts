import type { Database } from "bun:sqlite";
import {
  type ActivityItem,
  type InteractionMode,
  type ModelSelection,
  type PendingApproval,
  type RuntimeMode,
  type Thread,
  ThreadAttachment,
  type ThreadTurn,
} from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import {
  EFFORT_LEVELS,
  PROVIDER_KINDS,
  THREAD_RUNTIMES,
  lookupEnum,
  parseModelSelection,
  parseThreadStatus,
  parseTurnUsage,
  safeJsonParse,
} from "./rowDecoders.ts";
import { priceRunningTurns } from "./turnCost.ts";
import {
  type ActivityRow,
  type ApprovalRow,
  readTurnChildren,
  rowToActivity,
  rowToApproval,
  rowToTurn as baseRowToTurn,
  SELECT_TURN,
  type TurnRow as BaseTurnRow,
} from "./turnQueries.ts";

export {
  type ActivityRow,
  type ApprovalRow,
  hasCompletedTurnInEpoch,
  rowToActivity,
  rowToApproval,
  updateTurnOutcomeRow,
} from "./turnQueries.ts";

export interface TurnRow extends BaseTurnRow {
  readonly attachments_json?: string | null;
}

const decodeAttachments = Schema.decodeUnknownOption(Schema.Array(ThreadAttachment));

export const rowToTurn = (
  row: TurnRow,
  fallbackModelSelection: ModelSelection,
  activities: ActivityItem[],
  approvals: PendingApproval[],
  preparsedModelSelection?: ModelSelection,
): ThreadTurn => {
  const base = baseRowToTurn(
    row,
    fallbackModelSelection,
    activities,
    approvals,
    preparsedModelSelection,
  );
  const attOpt = row.attachments_json
    ? decodeAttachments(safeJsonParse(row.attachments_json))
    : null;
  if (attOpt && attOpt._tag === "Some" && attOpt.value.length > 0) {
    return { ...base, attachments: [...attOpt.value] };
  }
  return base;
};

export const insertTurnRow = (db: Database, seq: number, turn: ThreadTurn): void => {
  const attachmentsJson =
    turn.attachments && turn.attachments.length > 0 ? JSON.stringify(turn.attachments) : null;
  db.query(
    `INSERT INTO turns
       (id, thread_id, seq, origin, session_epoch, user_message, assistant_message, thinking_text, status, started_at, model_selection_json, attachments_json)
     VALUES (?, ?, ?, ?, ?, ?, '', '', 'running', ?, ?, ?)`,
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
  );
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

  const activitiesByTurn = new Map<string, ActivityItem[]>();
  for (const row of activityRows) {
    const list = activitiesByTurn.get(row.turn_id) ?? [];
    list.push(rowToActivity(row));
    activitiesByTurn.set(row.turn_id, list);
  }

  const approvalsByTurn = new Map<string, PendingApproval[]>();
  for (const row of approvalRows) {
    const list = approvalsByTurn.get(row.turn_id) ?? [];
    list.push(rowToApproval(row));
    approvalsByTurn.set(row.turn_id, list);
  }

  let lastModelSelectionJson: string | null = null;
  let lastModelSelection = thread.modelSelection;
  return turnRows.map((row) => {
    let modelSelection: ModelSelection;
    if (row.model_selection_json === lastModelSelectionJson) {
      modelSelection = lastModelSelection;
    } else {
      modelSelection = parseModelSelection(row.model_selection_json, thread.modelSelection);
      lastModelSelectionJson = row.model_selection_json;
      lastModelSelection = modelSelection;
    }
    return rowToTurn(
      row,
      thread.modelSelection,
      activitiesByTurn.get(row.id) ?? [],
      approvalsByTurn.get(row.id) ?? [],
      modelSelection,
    );
  });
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

export interface ThreadRow {
  readonly id: string;
  readonly project_id: string;
  readonly project_name: string;
  readonly title: string;
  readonly runtime: string;
  readonly branch: string;
  readonly worktree_path: string | null;
  readonly cwd: string;
  readonly provider_id: string;
  readonly provider_kind: string;
  readonly model: string;
  readonly effort: string | null;
  readonly runtime_mode: string;
  readonly interaction_mode: string;
  readonly status_json: string;
  readonly cost_usd?: number | null;
  readonly settled_at: string | null;
  readonly provider_session_id: string | null;
  readonly session_epoch?: number | null;
  readonly active_summary?: string | null;
  readonly last_context_hash?: string | null;
  readonly last_usage_json?: string | null;
  readonly compact_at_tokens?: number | null;
  readonly created_at: string;
  readonly updated_at: string;
}

const RUNTIME_MODES = {
  auto: "auto",
  "approval-required": "approval-required",
  "full-access": "full-access",
} as const satisfies Record<RuntimeMode, RuntimeMode>;

const INTERACTION_MODES = {
  default: "default",
  plan: "plan",
} as const satisfies Record<InteractionMode, InteractionMode>;

export const rowToThread = (row: ThreadRow): Thread => {
  const runtime = lookupEnum(THREAD_RUNTIMES, row.runtime) ?? "local";
  const providerKind = lookupEnum(PROVIDER_KINDS, row.provider_kind) ?? "claude";
  const effort = lookupEnum(EFFORT_LEVELS, row.effort);
  const runtimeMode = lookupEnum(RUNTIME_MODES, row.runtime_mode) ?? "auto";
  const interactionMode = lookupEnum(INTERACTION_MODES, row.interaction_mode) ?? "default";
  const status = parseThreadStatus(row.status_json);
  const lastUsage = parseTurnUsage(row.last_usage_json);

  return {
    id: ThreadId.make(row.id),
    projectId: ProjectId.make(row.project_id),
    projectName: row.project_name,
    title: row.title,
    runtime,
    branch: row.branch,
    ...(row.worktree_path ? { worktreePath: row.worktree_path } : {}),
    cwd: row.cwd,
    modelSelection: {
      providerId: ProviderId.make(row.provider_id),
      providerKind,
      model: row.model,
      ...(effort !== undefined ? { effort } : {}),
    },
    runtimeMode,
    interactionMode,
    status,
    ...(typeof row.cost_usd === "number" && row.cost_usd > 0 ? { costUsd: row.cost_usd } : {}),
    ...(row.settled_at ? { settledAt: row.settled_at } : {}),
    ...(row.provider_session_id ? { providerSessionId: row.provider_session_id } : {}),
    ...(typeof row.session_epoch === "number" ? { sessionEpoch: row.session_epoch } : {}),
    ...(row.active_summary ? { activeSummary: row.active_summary } : {}),
    ...(lastUsage !== undefined ? { lastUsage } : {}),
    ...(typeof row.compact_at_tokens === "number" && row.compact_at_tokens > 0
      ? { compactAtTokens: row.compact_at_tokens }
      : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const THREAD_BY_ID_SELECT = `
  SELECT t.*, COALESCE((SELECT SUM(cost_usd) FROM turns WHERE thread_id = t.id), 0) AS cost_usd
  FROM threads t
  WHERE t.id = ?
`;

const THREAD_LIST_SELECT = `
  SELECT t.*, COALESCE(tc.cost_usd, 0) AS cost_usd
  FROM threads t
  LEFT JOIN (SELECT thread_id, SUM(cost_usd) AS cost_usd FROM turns GROUP BY thread_id) tc
    ON tc.thread_id = t.id
  ORDER BY t.updated_at DESC
`;

export const readThreadById = (db: Database, threadId: string): Thread | null => {
  const row = db.query<ThreadRow, [string]>(THREAD_BY_ID_SELECT).get(threadId);
  return row ? rowToThread(row) : null;
};

export const listAllThreads = (db: Database): ReadonlyArray<Thread> => {
  const rows = db.query<ThreadRow, []>(THREAD_LIST_SELECT).all();
  return rows.map(rowToThread);
};

export const readThreadContextHash = (db: Database, threadId: string): string | null => {
  const row = db
    .query<{ readonly last_context_hash: string | null }, [string]>(
      "SELECT last_context_hash FROM threads WHERE id = ?",
    )
    .get(threadId);
  return row?.last_context_hash ?? null;
};

export const updateThreadContextHash = (
  db: Database,
  threadId: string,
  hash: string | null,
  expectedSessionEpoch?: number,
): void => {
  if (expectedSessionEpoch !== undefined) {
    db.query("UPDATE threads SET last_context_hash = ? WHERE id = ? AND session_epoch = ?").run(
      hash,
      threadId,
      expectedSessionEpoch,
    );
    return;
  }
  db.query("UPDATE threads SET last_context_hash = ? WHERE id = ?").run(hash, threadId);
};

export const recoverInterruptedThreads = (db: Database): void => {
  const hasRunningTurns =
    db
      .query<{ readonly present: number }, []>(
        "SELECT 1 AS present FROM turns WHERE status = 'running' LIMIT 1",
      )
      .get() !== null;
  const hasRunningActivities =
    db
      .query<{ readonly present: number }, []>(
        "SELECT 1 AS present FROM activities WHERE status = 'running' LIMIT 1",
      )
      .get() !== null;
  const hasPendingApprovals =
    db
      .query<{ readonly present: number }, []>(
        "SELECT 1 AS present FROM approvals WHERE status = 'pending' LIMIT 1",
      )
      .get() !== null;
  const hasNonIdleThreads =
    db
      .query<{ readonly present: number }, []>(
        `SELECT 1 AS present FROM threads
         WHERE status_json != '{"kind":"idle"}'
           AND (status_json LIKE '%"running"%' OR status_json LIKE '%"needs-input"%')
         LIMIT 1`,
      )
      .get() !== null;
  if (!hasRunningTurns && !hasRunningActivities && !hasPendingApprovals && !hasNonIdleThreads) {
    return;
  }
  const now = new Date().toISOString();
  db.transaction(() => {
    if (hasRunningTurns) {
      priceRunningTurns(db);
      db.query(
        `UPDATE turns
         SET status = 'interrupted', completed_at = COALESCE(completed_at, ?), error = COALESCE(error, 'Server restarted while running')
         WHERE status = 'running'`,
      ).run(now);
    }
    if (hasRunningActivities) {
      db.query(
        `UPDATE activities
         SET status = 'failed', completed_at = COALESCE(completed_at, ?)
         WHERE status = 'running'`,
      ).run(now);
    }
    if (hasPendingApprovals) {
      db.query(
        `UPDATE approvals
         SET status = 'resolved'
         WHERE status = 'pending'`,
      ).run();
    }
    if (hasNonIdleThreads) {
      db.query(
        `UPDATE threads
         SET status_json = ?
         WHERE status_json LIKE '%"running"%' OR status_json LIKE '%"needs-input"%'`,
      ).run('{"kind":"idle"}');
    }
  })();
};

export const TITLE_LIMIT = 72;

export const deriveThreadInputTitle = (prompt: string, explicit?: string): string => {
  const candidate = explicit?.trim() || prompt.trim().split(/\r?\n/)[0]?.trim() || "New thread";
  return candidate.slice(0, TITLE_LIMIT);
};

export const formatPromptWithAttachments = (
  prompt: string,
  attachments: ReadonlyArray<ThreadAttachment> | undefined,
): string => {
  if (!attachments || attachments.length === 0) return prompt;
  const sections = attachments.map((att) => {
    if (att.content && att.content.length > 0) {
      return `\n\n<attached_file name="${att.name}">\n${att.content.slice(0, 64_000)}\n</attached_file>`;
    }
    if (att.path) {
      return `\n\nAttached file "${att.name}": ${att.path}`;
    }
    return `\n\nAttached file: ${att.name}`;
  });
  return `${prompt}${sections.join("")}`;
};

export const insertThreadRow = (
  db: Database,
  input: {
    readonly id: ThreadId;
    readonly projectId: ProjectId;
    readonly projectName: string;
    readonly title: string;
    readonly runtime: Thread["runtime"];
    readonly branch: string;
    readonly worktreePath?: string;
    readonly cwd: string;
    readonly modelSelection: Thread["modelSelection"];
    readonly runtimeMode: Thread["runtimeMode"];
    readonly interactionMode: Thread["interactionMode"];
    readonly status: Thread["status"];
    readonly now: string;
  },
): Thread | null => {
  db.query(
    `INSERT INTO threads
       (id, project_id, project_name, title, runtime, branch, worktree_path, cwd, provider_id, provider_kind, model, effort, runtime_mode, interaction_mode, status_json, settled_at, provider_session_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
  ).run(
    input.id,
    input.projectId,
    input.projectName,
    input.title,
    input.runtime,
    input.branch,
    input.worktreePath ?? null,
    input.cwd,
    input.modelSelection.providerId,
    input.modelSelection.providerKind,
    input.modelSelection.model,
    input.modelSelection.effort ?? null,
    input.runtimeMode,
    input.interactionMode,
    JSON.stringify(input.status),
    input.now,
    input.now,
  );
  return readThreadById(db, input.id);
};

export const readThreadActiveRuntime = (
  db: Database,
  threadId: string,
): Thread["runtime"] | null => {
  const row = db
    .query<{ readonly active_runtime: string | null }, [string]>(
      "SELECT active_runtime FROM threads WHERE id = ?",
    )
    .get(threadId);
  return lookupEnum(THREAD_RUNTIMES, row?.active_runtime) ?? null;
};

export const readSessionModelSelection = (
  db: Database,
  thread: Thread,
): Thread["modelSelection"] | null => {
  const row = db
    .query<{ readonly model_selection_json: string }, [string, number]>(
      "SELECT model_selection_json FROM turns WHERE thread_id = ? AND session_epoch = ? ORDER BY seq DESC LIMIT 1",
    )
    .get(thread.id, thread.sessionEpoch ?? 0);
  return row ? parseModelSelection(row.model_selection_json, thread.modelSelection) : null;
};

export const renameThreadRow = (db: Database, threadId: string, title: string): Thread | null => {
  db.query("UPDATE threads SET title = ?, updated_at = ? WHERE id = ?").run(
    title,
    new Date().toISOString(),
    threadId,
  );
  return readThreadById(db, threadId);
};

export const updateThreadRow = (
  db: Database,
  input: {
    readonly id: ThreadId;
    readonly title: string;
    readonly runtime: Thread["runtime"];
    readonly branch: string;
    readonly worktreePath: string | null;
    readonly cwd: string;
    readonly modelSelection: Thread["modelSelection"];
    readonly runtimeMode: Thread["runtimeMode"];
    readonly interactionMode: Thread["interactionMode"];
    readonly providerSessionId: string | null;
    readonly compactAtTokens: number | null;
    readonly activeRuntime: Thread["runtime"] | null;
    readonly now: string;
  },
): Thread | null => {
  db.query(
    `UPDATE threads
     SET title = ?, runtime = ?, active_runtime = ?, branch = ?, worktree_path = ?, cwd = ?,
         provider_id = ?, provider_kind = ?, model = ?, effort = ?,
         runtime_mode = ?, interaction_mode = ?, provider_session_id = ?, compact_at_tokens = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    input.title,
    input.runtime,
    input.activeRuntime,
    input.branch,
    input.worktreePath,
    input.cwd,
    input.modelSelection.providerId,
    input.modelSelection.providerKind,
    input.modelSelection.model,
    input.modelSelection.effort ?? null,
    input.runtimeMode,
    input.interactionMode,
    input.providerSessionId,
    input.compactAtTokens,
    input.now,
    input.id,
  );
  return readThreadById(db, input.id);
};
