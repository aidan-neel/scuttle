import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { Harness } from "./harness.ts";
import { asRecord, getArray, getString, optString, records } from "./json.ts";

export interface OwnedWorktree {
  readonly threadId: string;
  readonly path: string;
  readonly branch: string | null;
}

export interface AgentFootprint {
  readonly agentId: string;
  readonly threadIds: ReadonlyArray<string>;
  readonly delegationIds: ReadonlyArray<string>;
  readonly issueIds: ReadonlyArray<string>;
  readonly memoryIds: ReadonlyArray<string>;
  readonly scheduleIds: ReadonlyArray<string>;
  readonly worktrees: ReadonlyArray<OwnedWorktree>;
  readonly checkpointRefs: ReadonlyArray<string>;
  readonly sqlite: ReadonlyArray<string>;
}

const git = (repo: string, args: ReadonlyArray<string>): ReadonlyArray<string> => {
  const result = Bun.spawnSync(["git", "-C", repo, ...args], { stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString().trim()}`);
  }
  return result.stdout
    .toString()
    .split("\n")
    .filter((line) => line.length > 0);
};

const checkpointRefsOf = (repo: string, threadIds: ReadonlyArray<string>) =>
  threadIds.flatMap((id) =>
    git(repo, ["for-each-ref", "--format=%(refname)", `refs/scuttle/checkpoints/${id}/`]),
  );

// Every column of every table, so a new table that forgets the purge is caught without edits here.
export const sqliteReferences = (h: Harness, ids: ReadonlyArray<string>): ReadonlyArray<string> => {
  const db = h.sqlite();
  try {
    const tables = db
      .query<{ readonly name: string }, []>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
      )
      .all();
    return tables.flatMap(({ name }) => {
      const columns = db
        .query<{ readonly name: string }, [string]>("SELECT name FROM pragma_table_info(?)")
        .all(name);
      return columns.flatMap((column) => {
        const match = ids.map(() => `instr(CAST("${column.name}" AS TEXT), ?) > 0`).join(" OR ");
        const row = db
          .query<{ readonly n: number }, string[]>(
            `SELECT COUNT(*) AS n FROM "${name}" WHERE ${match}`,
          )
          .get(...ids);
        return row && row.n > 0 ? [`${name}.${column.name}=${row.n}`] : [];
      });
    });
  } finally {
    db.close();
  }
};

const idsOf = (value: unknown, label: string) =>
  records(value, label).map((item) => getString(item, "id", label));

export const captureAgentFootprint = async (
  h: Harness,
  repo: string,
  agentId: string,
): Promise<AgentFootprint> => {
  const detail = asRecord(await h.apiOk("GET", `/api/agents/${agentId}`), "agentDetail");
  const primaryThreadId = getString(asRecord(detail.agent, "agent"), "primaryThreadId");
  const delegations = records(getArray(detail, "delegations"), "delegations");
  const threadIds = [primaryThreadId, ...delegations.map((d) => getString(d, "childThreadId"))];
  const delegationIds = delegations.map((d) => getString(d, "id"));
  const issueIds = idsOf(detail.issues, "issues");
  const memoryIds = idsOf(detail.memories, "memories");
  const workspace = asRecord(await h.apiOk("GET", "/api/workspace"), "workspace");
  const worktrees = records(getArray(workspace, "threads"), "threads").flatMap((thread) => {
    const threadId = getString(thread, "id");
    const path = optString(thread, "worktreePath");
    if (path === undefined || !threadIds.includes(threadId)) return [];
    return [{ threadId, path, branch: optString(thread, "branch") ?? null }];
  });
  const schedules = records(await h.apiOk("GET", "/api/schedules"), "schedules");
  const scheduleIds = schedules
    .filter((task) => threadIds.includes(String(task.threadId)))
    .map((task) => getString(task, "id"));
  return {
    agentId,
    threadIds,
    delegationIds,
    issueIds,
    memoryIds,
    scheduleIds,
    worktrees,
    checkpointRefs: checkpointRefsOf(repo, threadIds),
    sqlite: sqliteReferences(h, [
      agentId,
      ...threadIds,
      ...delegationIds,
      ...issueIds,
      ...memoryIds,
      ...scheduleIds,
    ]),
  };
};

const pathsNaming = (root: string, ids: ReadonlyArray<string>): ReadonlyArray<string> =>
  NodeFS.existsSync(root)
    ? [...new Bun.Glob("**/*").scanSync({ cwd: root, dot: true, onlyFiles: false })]
        .filter((entry) => ids.some((id) => NodePath.basename(entry).includes(id)))
        .map((entry) => NodePath.join(root, entry))
    : [];

// Model performance history outlives its threads on purpose: it is spend and speed telemetry.
const RETAINED_TABLES = ["model_performance_runs."];

/** Everything the deleted agent left behind; an empty list means the purge was complete. */
export const findAgentResidue = async (
  h: Harness,
  repo: string,
  footprint: AgentFootprint,
): Promise<ReadonlyArray<string>> => {
  const { agentId, threadIds, delegationIds, issueIds, memoryIds, scheduleIds } = footprint;
  const ids = [agentId, ...threadIds, ...delegationIds, ...issueIds, ...memoryIds, ...scheduleIds];
  const gone = [
    `/api/agents/${agentId}`,
    `/api/agents/${agentId}/memories`,
    `/api/agents/${agentId}/issues`,
    ...threadIds.map((id) => `/api/threads/${id}`),
    ...delegationIds.map((id) => `/api/delegations/${id}`),
    ...scheduleIds.map((id) => `/api/schedules/${id}`),
  ];
  const served: string[] = [];
  for (const path of gone) {
    const { status } = await h.api("GET", path);
    if (status !== 404) served.push(`REST GET ${path} -> ${status}`);
  }
  for (const path of ["/api/workspace", "/api/agents", "/api/schedules", "/api/model-tiers"]) {
    const body = JSON.stringify(await h.apiOk("GET", path));
    const named = ids.filter((id) => body.includes(id));
    if (named.length > 0) served.push(`REST ${path} still names ${named.join(", ")}`);
  }
  const listed = git(repo, ["worktree", "list", "--porcelain"]);
  return [
    ...served,
    ...sqliteReferences(h, ids)
      .filter((ref) => !RETAINED_TABLES.some((table) => ref.startsWith(table)))
      .map((ref) => `SQLite ${ref}`),
    ...footprint.worktrees.flatMap(({ path }) => [
      ...(NodeFS.existsSync(path) ? [`worktree directory ${path}`] : []),
      ...(listed.includes(`worktree ${path}`) ? [`git worktree list ${path}`] : []),
    ]),
    ...footprint.worktrees.flatMap(({ branch }) =>
      branch === null
        ? []
        : git(repo, ["for-each-ref", "--format=%(refname)", `refs/heads/${branch}`]).map(
            (ref) => `unused branch ${ref}`,
          ),
    ),
    ...checkpointRefsOf(repo, threadIds).map((ref) => `git ref ${ref}`),
    ...pathsNaming(h.dataDir, ids).map((path) => `data file ${path}`),
  ];
};
