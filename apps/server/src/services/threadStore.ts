import { recoverAgentMessages } from "./agentMessageRecovery.ts";
import { readCaptains } from "./captain/captainStore.ts";
import * as Schema from "effect/Schema";
import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import {
  ThreadSplitKind,
  THREAD_TITLE_MAX_LENGTH,
  type Thread,
  type ThreadAttachment,
} from "@scuttle/contracts";
import { FolderId, ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import {
  EFFORT_LEVELS,
  INTERACTION_MODES,
  PROVIDER_KINDS,
  RUNTIME_MODES,
  THREAD_RUNTIMES,
  lookupEnum,
  parseModelSelection,
  parseThreadStatus,
  parseTurnUsage,
} from "./rowDecoders.ts";
import {
  type EnvironmentColumns,
  type PendingEnvironmentColumns,
  readEnvironmentBinding,
  readPendingEnvironmentMove,
} from "./environment/environmentRows.ts";
import { oweRestartResumes } from "./restartResumeStore.ts";
import { logRuntimeEvent } from "./runtimeLog.ts";
import { recordRecoveredTurnCosts } from "./turnCost.ts";

export {
  hasCompletedTurnInEpoch,
  insertTurnRow,
  nextTurnSeq,
  readRecentTurnsForThread,
  readTurnById,
  readTurnsForThread,
  updateTurnOutcomeRow,
} from "./turnQueries.ts";

export interface ThreadRow extends EnvironmentColumns, PendingEnvironmentColumns {
  readonly id: string;
  readonly parent_thread_id: string | null;
  readonly captain_id?: string | null;
  readonly captain_thread_id?: string | null;
  readonly folder_id?: string | null;
  readonly pinned?: number | null;
  readonly tags_json?: string | null;
  readonly keep_awake?: number | null;
  readonly split_kind?: string | null;
  readonly worker_parent_id?: string | null;
  readonly worker_title: string | null;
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
  readonly pinned_at?: string | null;
  readonly snoozed_until?: string | null;
  readonly archived_at?: string | null;
  readonly unread_at?: string | null;
  readonly spawned?: number | null;
  readonly remote_thread_id?: string | null;
  readonly provider_session_id: string | null;
  readonly session_epoch?: number | null;
  readonly active_summary?: string | null;
  readonly last_context_hash?: string | null;
  readonly last_usage_json?: string | null;
  readonly compact_at_tokens?: number | null;
  readonly created_at: string;
  readonly updated_at: string;
}

const decodeTags = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const decodeSplitKind = Schema.decodeUnknownSync(ThreadSplitKind);

export const rowToThread = (row: ThreadRow): Thread => {
  const runtime = lookupEnum(THREAD_RUNTIMES, row.runtime) ?? "local";
  const providerKind = lookupEnum(PROVIDER_KINDS, row.provider_kind) ?? "claude";
  const effort = lookupEnum(EFFORT_LEVELS, row.effort);
  const runtimeMode = lookupEnum(RUNTIME_MODES, row.runtime_mode) ?? "full-access";
  const interactionMode = lookupEnum(INTERACTION_MODES, row.interaction_mode) ?? "default";
  const status = parseThreadStatus(row.status_json);
  const lastUsage = parseTurnUsage(row.last_usage_json);
  const environment = readEnvironmentBinding(row);
  const pendingEnvironmentMove = readPendingEnvironmentMove(row);

  return {
    id: ThreadId.make(row.id),
    ...(row.parent_thread_id ? { parentThreadId: ThreadId.make(row.parent_thread_id) } : {}),
    ...(row.captain_thread_id ? { captainThreadId: ThreadId.make(row.captain_thread_id) } : {}),
    ...(row.folder_id ? { folderId: FolderId.make(row.folder_id) } : {}),
    ...(row.split_kind ? { splitKind: decodeSplitKind(row.split_kind) } : {}),
    ...(row.tags_json
      ? {
          tags: decodeTags(row.tags_json),
        }
      : {}),
    ...(row.keep_awake != null ? { keepAwake: !!row.keep_awake } : {}),
    ...(row.pinned != null ? { pinned: !!row.pinned || !!row.pinned_at } : {}),
    ...(row.worker_parent_id && row.worker_title !== null
      ? { worker: { parentThreadId: ThreadId.make(row.worker_parent_id), title: row.worker_title } }
      : {}),
    ...(row.spawned ? { spawned: true } : {}),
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
      ...omitUndefined({ effort }),
    },
    runtimeMode,
    interactionMode,
    status,
    ...(typeof row.cost_usd === "number" && row.cost_usd > 0 ? { costUsd: row.cost_usd } : {}),
    ...omitUndefined({
      settledAt: row.settled_at || undefined,
      pinnedAt: row.pinned_at || undefined,
      snoozedUntil: row.snoozed_until || undefined,
      archivedAt: row.archived_at || undefined,
      unreadAt: row.unread_at || undefined,
      providerSessionId: row.provider_session_id || undefined,
    }),
    ...(typeof row.session_epoch === "number" ? { sessionEpoch: row.session_epoch } : {}),
    ...omitUndefined({ activeSummary: row.active_summary || undefined, lastUsage }),
    ...(typeof row.compact_at_tokens === "number" && row.compact_at_tokens > 0
      ? { compactAtTokens: row.compact_at_tokens }
      : {}),
    ...(environment === null ? {} : { environment }),
    ...(pendingEnvironmentMove === null ? {} : { pendingEnvironmentMove }),
    ...(row.remote_thread_id ? { remoteThreadId: ThreadId.make(row.remote_thread_id) } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const THREAD_LIST_SELECT = `
  SELECT t.*, c.thread_id AS captain_id,d.parent_thread_id AS worker_parent_id, d.title AS worker_title,
    COALESCE((SELECT SUM(cost_usd) FROM turns WHERE thread_id = t.id), 0) AS cost_usd
  FROM threads t
  LEFT JOIN thread_captains c ON c.thread_id=t.id
  LEFT JOIN agent_delegations d ON d.id = (
    SELECT id FROM agent_delegations WHERE child_thread_id = t.id ORDER BY created_at DESC LIMIT 1
  )
`;

export const hydrateThreads = (db: Database, rows: ThreadRow[]) => {
  if (!rows.some((row) => row.captain_id)) return rows.map(rowToThread);
  const captains = new Map(
    readCaptains(db, rows.length === 1 ? rows[0]?.id : undefined).map(({ threadId, ...data }) => [
      threadId,
      data,
    ]),
  );
  return rows.map((row) => {
    const thread = rowToThread(row);
    return { ...thread, ...captains.get(thread.id) };
  });
};
const THREAD_BY_ID_SELECT = `${THREAD_LIST_SELECT} WHERE t.id = ?`;
const THREAD_LIST_ORDER = "ORDER BY t.updated_at DESC";

export const readThreadById = (db: Database, threadId: string): Thread | null => {
  const row = db.query<ThreadRow, [string]>(THREAD_BY_ID_SELECT).get(threadId);
  return row ? (hydrateThreads(db, [row])[0] ?? null) : null;
};

export const threadExists = (db: Database, threadId: string): boolean =>
  db
    .query<{ readonly present: number }, [string]>("SELECT 1 AS present FROM threads WHERE id = ?")
    .get(threadId) !== null;

export const hasPendingEnvironmentMove = (db: Database, threadId: string): boolean =>
  db
    .query<{ readonly present: number }, [string]>(
      "SELECT 1 AS present FROM threads WHERE id = ? AND pending_environment_at IS NOT NULL AND pending_environment_failure IS NULL",
    )
    .get(threadId) !== null;

export const listAllThreads = (db: Database): ReadonlyArray<Thread> => {
  const rows = db.query<ThreadRow, []>(`${THREAD_LIST_SELECT} ${THREAD_LIST_ORDER}`).all();
  return hydrateThreads(db, rows);
};

export const listThreadsPage = (
  db: Database,
  options: { readonly projectId?: string | undefined; readonly limit: number },
): ReadonlyArray<Thread> => {
  const limit = Math.max(1, Math.trunc(options.limit));
  const rows =
    options.projectId === undefined
      ? db
          .query<ThreadRow, [number]>(`${THREAD_LIST_SELECT} ${THREAD_LIST_ORDER} LIMIT ?`)
          .all(limit)
      : db
          .query<ThreadRow, [string, number]>(
            `${THREAD_LIST_SELECT} WHERE t.project_id = ? ${THREAD_LIST_ORDER} LIMIT ?`,
          )
          .all(options.projectId, limit);
  return hydrateThreads(db, rows);
};

export { readThreadContextHash, updateThreadContextHash } from "./threadContextHash.ts";
export const recoverInterruptedThreads = (db: Database): void => {
  const runningTurns = db
    .query<
      {
        readonly id: string;
        readonly thread_id: string;
        readonly started_at: string;
        readonly completed_at: string | null;
      },
      []
    >("SELECT id, thread_id, started_at, completed_at FROM turns WHERE status = 'running'")
    .all();
  const hasRunningTurns = runningTurns.length > 0;
  const hasRunningActivities =
    db
      .query<{ readonly present: number }, []>(
        "SELECT 1 AS present FROM activities WHERE status = 'running' LIMIT 1",
      )
      .get() !== null;
  const hasPendingApprovals =
    db
      .query<{ readonly present: number }, []>(
        "SELECT 1 AS present FROM approvals WHERE status = 'pending' AND follow_up_owed = 0 LIMIT 1",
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
      recordRecoveredTurnCosts(db, now);
      recoverAgentMessages(db, now);
      oweRestartResumes(db);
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
         WHERE status = 'pending' AND follow_up_owed = 0`,
      ).run();
    }
    if (hasNonIdleThreads) {
      db.query(
        `UPDATE threads
         SET status_json = ?
         WHERE status_json LIKE '%"running"%' OR status_json LIKE '%"needs-input"%'`,
      ).run('{"kind":"idle"}');
      db.query(
        `UPDATE threads
         SET status_json = json_object('kind', 'needs-input', 'approvalId', open.id, 'turnEnded', json('true'))
         FROM (SELECT id, thread_id, MAX(created_at) FROM approvals
               WHERE status = 'pending' AND follow_up_owed = 1 GROUP BY thread_id) AS open
         WHERE threads.id = open.thread_id`,
      ).run();
    }
  })();

  for (const turn of runningTurns) {
    logRuntimeEvent({
      event: "turn.finished",
      threadId: turn.thread_id,
      turnId: turn.id,
      status: "interrupted",
      reason: "restart",
      durationMs: Math.max(0, Date.parse(turn.completed_at ?? now) - Date.parse(turn.started_at)),
    });
  }
};

export const deriveThreadInputTitle = (prompt: string, explicit?: string): string => {
  const candidate = explicit?.trim() || prompt.trim().split(/\r?\n/)[0]?.trim() || "New thread";
  return candidate.slice(0, THREAD_TITLE_MAX_LENGTH);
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
    readonly compactAtTokens?: number | undefined;
    readonly environment?: Thread["environment"];
    readonly spawned?: boolean | undefined;
    readonly now: string;
  },
): Thread | null => {
  const compactAt =
    typeof input.compactAtTokens === "number" &&
    Number.isFinite(input.compactAtTokens) &&
    input.compactAtTokens > 0
      ? Math.round(input.compactAtTokens)
      : null;
  db.query(
    `INSERT INTO threads
       (id, project_id, project_name, title, runtime, branch, worktree_path, cwd, provider_id, provider_kind, model, effort, runtime_mode, interaction_mode, status_json, settled_at, provider_session_id, compact_at_tokens, environment_id, environment_name, spawned, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?)`,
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
    compactAt,
    input.environment?.id ?? null,
    input.environment?.name ?? null,
    input.spawned ? 1 : 0,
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
