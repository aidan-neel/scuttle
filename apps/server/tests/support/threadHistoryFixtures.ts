import type { Database } from "bun:sqlite";

export const HISTORY_MODEL_JSON = JSON.stringify({
  providerId: "claude",
  providerKind: "claude",
  model: "claude-sonnet-4-5",
});

export type HistorySeedThread = {
  readonly id: string;
  readonly projectId: string;
  readonly projectName?: string;
  readonly title: string;
  readonly updatedAt: string;
  readonly branch?: string;
  readonly archivedAt?: string;
};

export type HistorySeedTurn = {
  readonly id: string;
  readonly threadId: string;
  readonly seq: number;
  readonly userMessage: string;
  readonly assistantMessage: string;
  readonly startedAt: string;
  readonly completedAt?: string | undefined;
  readonly thinkingText?: string | undefined;
  readonly finalReport?: string | undefined;
};

export const insertHistoryProject = (
  db: Database,
  id: string,
  name: string,
  createdAt = "2026-12-01T00:00:00.000Z",
) => {
  db.query(
    `INSERT INTO projects (id, name, path, is_git_repo, default_branch, created_at, updated_at)
     VALUES (?, ?, ?, 0, 'main', ?, ?)`,
  ).run(id, name, `/tmp/${id}`, createdAt, createdAt);
};

export const insertHistoryThread = (db: Database, input: HistorySeedThread) => {
  db.query(
    `INSERT INTO threads
       (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind,
        model, runtime_mode, interaction_mode, status_json, archived_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'local', ?, ?, 'claude', 'claude', 'claude-sonnet-4-5',
             'auto', 'default', '{"kind":"idle"}', ?, ?, ?)`,
  ).run(
    input.id,
    input.projectId,
    input.projectName ?? "History",
    input.title,
    input.branch ?? "main",
    `/tmp/${input.projectId}`,
    input.archivedAt ?? null,
    input.updatedAt,
    input.updatedAt,
  );
};

export const insertHistoryAgent = (
  db: Database,
  input: { readonly id: string; readonly projectId: string; readonly primaryThreadId: string },
) => {
  db.query(
    `INSERT INTO agents
       (id, project_id, name, purpose, primary_thread_id, model_selection_json, created_at, updated_at)
     VALUES (?, ?, ?, '', ?, ?, ?, ?)`,
  ).run(
    input.id,
    input.projectId,
    input.id,
    input.primaryThreadId,
    HISTORY_MODEL_JSON,
    "2026-12-01T00:00:00.000Z",
    "2026-12-01T00:00:00.000Z",
  );
};

export const insertHistoryWorkerDelegation = (
  db: Database,
  input: {
    readonly id: string;
    readonly agentId: string;
    readonly parentThreadId: string;
    readonly childThreadId: string;
    readonly title: string;
  },
) => {
  db.query(
    `INSERT INTO agent_delegations
       (id, agent_id, parent_thread_id, child_thread_id, key, role, kind, title, brief,
        model_selection_json, status, bounce_count, max_bounces, created_at)
     VALUES (?, ?, ?, ?, ?, 'worker', 'task', ?, 'brief', ?, 'completed', 0, 3, ?)`,
  ).run(
    input.id,
    input.agentId,
    input.parentThreadId,
    input.childThreadId,
    `KEY-${input.id}`,
    input.title,
    HISTORY_MODEL_JSON,
    "2026-12-01T00:00:00.000Z",
  );
};

export const insertHistoryTurn = (db: Database, input: HistorySeedTurn) => {
  db.query(
    `INSERT INTO turns
       (id, thread_id, seq, origin, session_epoch, user_message, assistant_message, thinking_text,
        status, started_at, completed_at, duration_ms, cost_usd, model_selection_json, final_report)
     VALUES (?, ?, ?, 'user', 0, ?, ?, ?, 'completed', ?, ?, 1000, 0.01, ?, ?)`,
  ).run(
    input.id,
    input.threadId,
    input.seq,
    input.userMessage,
    input.assistantMessage,
    input.thinkingText ?? "",
    input.startedAt,
    input.completedAt ?? input.startedAt,
    HISTORY_MODEL_JSON,
    input.finalReport ?? null,
  );
};

export const insertHistoryActivity = (
  db: Database,
  input: {
    readonly id: string;
    readonly turnId: string;
    readonly threadId: string;
    readonly seq: number;
    readonly kind: string;
    readonly label: string;
  },
) => {
  db.query(
    `INSERT INTO activities
       (id, turn_id, thread_id, seq, kind, label, active_label, status, started_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'completed', '2026-12-10T10:00:00.000Z')`,
  ).run(input.id, input.turnId, input.threadId, input.seq, input.kind, input.label, input.label);
};

export const insertHistoryApproval = (
  db: Database,
  input: { readonly id: string; readonly turnId: string; readonly threadId: string },
) => {
  db.query(
    `INSERT INTO approvals
       (id, thread_id, turn_id, kind, title, options_json, status, created_at)
     VALUES (?, ?, ?, 'permission', 'Allow command', '[{"id":"allow","label":"Allow"}]', 'resolved', ?)`,
  ).run(input.id, input.threadId, input.turnId, "2026-12-10T10:00:00.000Z");
};
