export type ThreadHistoryRole = "agent-primary" | "worker" | "thread";
export type ThreadArchivedFilter = "all" | "active" | "only";

export interface ThreadHistoryFilterInput {
  readonly projectId?: string | undefined;
  readonly since?: string | undefined;
  readonly until?: string | undefined;
  readonly threadRole?: ThreadHistoryRole | undefined;
  readonly agentId?: string | undefined;
  readonly archived?: ThreadArchivedFilter | undefined;
  readonly query?: string | undefined;
}

export interface ThreadHistorySqlFilter {
  readonly clauses: ReadonlyArray<string>;
  readonly params: ReadonlyArray<string>;
}

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, (char) => `\\${char}`);

export const normalizeIsoTimestamp = (value: string, field: string): string => {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid \`${field}\` timestamp "${value}". Use an ISO 8601 timestamp.`);
  }
  return new Date(parsed).toISOString();
};

const primaryThreadPredicate = (alias: string): string =>
  `EXISTS (SELECT 1 FROM agents ag WHERE ag.primary_thread_id = ${alias}.id)`;

const workerThreadPredicate = (alias: string): string =>
  `EXISTS (SELECT 1 FROM agent_delegations agd WHERE agd.child_thread_id = ${alias}.id)`;

const threadRolePredicate = (alias: string, role: ThreadHistoryRole): string => {
  const primary = primaryThreadPredicate(alias);
  const worker = workerThreadPredicate(alias);
  switch (role) {
    case "agent-primary":
      return primary;
    case "worker":
      return `NOT (${primary}) AND ${worker}`;
    case "thread":
      return `NOT (${primary}) AND NOT (${worker})`;
  }
};

const agentOwnershipPredicate = (alias: string): string =>
  `(EXISTS (SELECT 1 FROM agents ag WHERE ag.primary_thread_id = ${alias}.id AND ag.id = ?) OR EXISTS (SELECT 1 FROM agent_delegations agd WHERE agd.child_thread_id = ${alias}.id AND agd.agent_id = ?))`;

/**
 * Builds WHERE clauses over a threads alias. `timeColumn` is the timestamp filtered by
 * since/until: thread recency for listing, and the matched turn timestamp for search.
 */
export const buildThreadHistorySqlFilter = (
  alias: string,
  input: ThreadHistoryFilterInput,
  timeColumn: string,
): ThreadHistorySqlFilter => {
  const clauses: string[] = [];
  const params: string[] = [];

  if (input.projectId !== undefined) {
    clauses.push(`${alias}.project_id = ?`);
    params.push(input.projectId);
  }
  if (input.since !== undefined) {
    clauses.push(`${timeColumn} >= ?`);
    params.push(normalizeIsoTimestamp(input.since, "since"));
  }
  if (input.until !== undefined) {
    clauses.push(`${timeColumn} <= ?`);
    params.push(normalizeIsoTimestamp(input.until, "until"));
  }
  if (input.archived === "active") {
    clauses.push(`${alias}.archived_at IS NULL`);
  } else if (input.archived === "only") {
    clauses.push(`${alias}.archived_at IS NOT NULL`);
  }
  if (input.threadRole !== undefined) {
    clauses.push(threadRolePredicate(alias, input.threadRole));
  }
  if (input.agentId !== undefined) {
    clauses.push(agentOwnershipPredicate(alias));
    params.push(input.agentId, input.agentId);
  }
  const query = input.query?.trim();
  if (query !== undefined && query.length > 0) {
    const pattern = `%${escapeLike(query)}%`;
    clauses.push(
      `(${alias}.title LIKE ? ESCAPE '\\' OR ${alias}.project_name LIKE ? ESCAPE '\\' OR ${alias}.branch LIKE ? ESCAPE '\\')`,
    );
    params.push(pattern, pattern, pattern);
  }

  return { clauses, params };
};

export const whereSql = (clauses: ReadonlyArray<string>): string =>
  clauses.length === 0 ? "" : ` AND ${clauses.map((clause) => `(${clause})`).join(" AND ")}`;
