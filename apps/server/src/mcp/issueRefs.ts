import type { Database } from "bun:sqlite";
import type { AgentIssue } from "@scuttle/contracts";
import { readIssueById, readIssueByKey } from "../services/agent/agentIssueStore.ts";
import { listDelegations } from "../services/agent/agentWorkStore.ts";

/** Workers share the issue key counter, so an unknown key is often a worker's. */
export const unknownIssueMessage = (
  ref: string,
  workers: ReadonlyArray<{
    readonly key?: string | undefined;
    readonly title: string;
    readonly issueId?: string | undefined;
  }>,
  issues: ReadonlyArray<{ readonly id: string; readonly key: string }> = [],
): string => {
  const needle = ref.trim();
  const worker = workers.find((w) => w.key?.toUpperCase() === needle.toUpperCase());
  if (worker === undefined) {
    return `Issue "${needle}" is not one of this agent's issues. Pass its key (SCUT-3) or id from scuttle_issue_list.`;
  }
  const linked = issues.find((issue) => issue.id === worker.issueId)?.key;
  const hint =
    linked === undefined
      ? "Pass an issue key or id from scuttle_issue_list."
      : `That worker is linked to issue ${linked}; pass ${linked} to target the issue.`;
  return `"${needle}" is the key of the worker "${worker.title}", a thread, not an issue. ${hint}`;
};

/** Finds an agent's issue by id or key, or throws with what the reference might have meant. */
export const findAgentIssue = (db: Database, agentId: string, ref: string): AgentIssue => {
  const issue =
    readIssueById(db, agentId, ref) ?? readIssueByKey(db, agentId, ref.trim().toUpperCase());
  if (issue) return issue;

  const workers = listDelegations(db, agentId, Number.MAX_SAFE_INTEGER);
  const linked = workers.flatMap((worker) => {
    const linkedIssue = worker.issueId ? readIssueById(db, agentId, worker.issueId) : null;
    return linkedIssue ? [linkedIssue] : [];
  });
  throw new Error(unknownIssueMessage(ref, workers, linked));
};
