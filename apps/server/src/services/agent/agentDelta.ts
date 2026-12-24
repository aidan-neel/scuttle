import type { Database } from "bun:sqlite";
import type { AgentDelegation } from "@scuttle/contracts";
import { formatResolvedApprovals, listResolvedPermissionApprovals } from "../approvalOutcomes.ts";
import { listQueuedTurnsByThread } from "../threadQueueStore.ts";
import { activeWorkersSection } from "./activeWorkers.ts";
import { promptIssueTitle } from "./agentIssuePromptText.ts";
import { formatPrLink } from "./agentLinks.ts";
import { truncate } from "./agentText.ts";
import {
  formatDelegationMention,
  listActiveWorkers,
  listIssuesAssignedToAgent,
  listRecentUserIssueActivities,
  listUnnotifiedSettledDelegations,
  listUnnotifiedSettledDelegationsByParentThread,
  type SeenResult,
} from "./agentWorkStore.ts";
import { describeModelFallback } from "./modelFallbackStore.ts";
import { readWorktreeStart } from "./workerWorktreeStore.ts";

const formatSettledDelegation = (db: Database, d: AgentDelegation): string => {
  const entry = `- [${d.status}] ${formatDelegationMention(d)} (delegation ${d.id})${d.prUrl ? ` PR ${formatPrLink(d.prUrl)}` : ""}${d.resultSummary ? `: ${truncate(d.resultSummary, 240)}` : ""}`;
  const approvals = formatResolvedApprovals(listResolvedPermissionApprovals(db, d.childThreadId));

  const start = readWorktreeStart(db, d.id);
  const warnings =
    start?.kind === "ready" ? start.warnings.map((w) => w.code + ": " + w.message) : [];
  const held = listQueuedTurnsByThread(db, d.childThreadId).length;
  const heldNote =
    held > 0
      ? `  It never started ${held} queued ${held === 1 ? "message" : "messages"}. They run first if you message it with scuttle_task_message.`
      : "";
  const moved = describeModelFallback(d);
  return [entry, moved && `  ${moved}`, ...warnings, approvals, heldNote]
    .filter(Boolean)
    .join("\n");
};

export const seenResults = (surfaced: ReadonlyArray<AgentDelegation>): ReadonlyArray<SeenResult> =>
  surfaced.map((d) => ({ delegationId: d.id, completedAt: d.completedAt ?? null }));

export const assembleAgentDelta = (input: {
  readonly workerContext?: (() => string) | undefined;
  readonly db: Database;
  readonly agentId: string;
  readonly parentThreadId: string;
  readonly profileHash: string;
}): { readonly header: string; readonly surfacedDelegations: ReadonlyArray<AgentDelegation> } => {
  const { db, agentId, parentThreadId, profileHash } = input;
  const unnotified = listUnnotifiedSettledDelegations(db, agentId);
  const runningCount = listActiveWorkers(db, { parentThreadId, agentId }).filter(
    (worker) => worker.status !== "queued",
  ).length;
  const activeWorkers = activeWorkersSection(db, { parentThreadId, agentId });
  const openIssues = listIssuesAssignedToAgent(db, agentId).filter(
    (i) => i.state !== "done" && i.state !== "canceled",
  );
  const assignedToMe = openIssues.filter(
    (i) => i.assignee.kind === "agent" && i.assignee.agentId === agentId,
  );
  const needsYouIssues = openIssues.filter((i) => i.state === "needs_you");
  const recentUserUpdates = listRecentUserIssueActivities(db, agentId, 4);
  const empty = !unnotified.length && !activeWorkers.length && !openIssues.length;
  if (empty) return { header: input.workerContext?.() ?? "", surfacedDelegations: [] };
  const lines: string[] = [`<scuttle_agent_delta profileHash="${profileHash}">`];
  if (unnotified.length > 0) {
    lines.push("Newly settled delegations:");
    for (const d of unnotified) lines.push(formatSettledDelegation(db, d));
  }
  if (input.workerContext) lines.push(input.workerContext());
  lines.push(
    `Running delegations: ${runningCount}`,
    ...activeWorkers,
    `Open issues: ${openIssues.length}`,
  );
  if (assignedToMe.length > 0) {
    lines.push("Issues assigned to you:");
    for (const issue of assignedToMe.slice(0, 6))
      lines.push(
        `- ${issue.key} [${issue.state}, ${issue.priority}] (${issue.id}): ${promptIssueTitle(issue)}`,
      );
  }
  if (needsYouIssues.length > 0) {
    lines.push("Issues waiting on user (needs_you):");
    for (const issue of needsYouIssues.slice(0, 4))
      lines.push(`- ${issue.key} (${issue.id}): ${promptIssueTitle(issue)}`);
  }
  if (recentUserUpdates.length > 0) {
    lines.push("Recent user issue updates:");
    for (const item of recentUserUpdates)
      lines.push(
        `- ${item.issueKey} (${item.activity.kind}): ${truncate(item.activity.body, 140)}`,
      );
  }
  lines.push("</scuttle_agent_delta>");
  return { header: lines.join("\n"), surfacedDelegations: unnotified };
};

export const assembleThreadDelta = (
  db: Database,
  threadId: string,
): { readonly header: string; readonly surfacedDelegations: ReadonlyArray<AgentDelegation> } => {
  const unnotified = listUnnotifiedSettledDelegationsByParentThread(db, threadId);
  const activeWorkers = activeWorkersSection(db, { parentThreadId: threadId });
  if (unnotified.length === 0 && activeWorkers.length === 0)
    return { header: "", surfacedDelegations: [] };
  const activeCount = listActiveWorkers(db, { parentThreadId: threadId }).length;
  const lines: string[] = [`<scuttle_thread_delta threadId="${threadId}">`];
  if (unnotified.length > 0) {
    lines.push("Newly settled child delegations:");
    for (const d of unnotified) lines.push(formatSettledDelegation(db, d));
  }
  lines.push(
    `Active child delegations: ${activeCount}`,
    ...activeWorkers,
    "</scuttle_thread_delta>",
  );
  return { header: lines.join("\n"), surfacedDelegations: unnotified };
};
