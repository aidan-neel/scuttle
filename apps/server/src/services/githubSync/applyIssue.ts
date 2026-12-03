import type { Database } from "bun:sqlite";
import type { AgentIssue, GithubIssueGoneReason } from "@scuttle/contracts";
import { AgentId, AgentIssueId } from "@scuttle/shared/ids";
import { formatIssueLink } from "../agent/agentLinks.ts";
import {
  insertIssue,
  readIssueByIdOnly,
  readIssueByKey,
  updateIssueRow,
} from "../agent/agentWorkStore.ts";
import type { RemoteIssue } from "./githubApi.ts";
import { mergeRemoteIssue } from "./githubMerge.ts";
import {
  findActiveLink,
  insertLink,
  type LinkRecord,
  type RepoKey,
  saveLink,
} from "./linkStore.ts";

export interface ApplyContext {
  readonly db: Database;
  readonly projectId: string;
  readonly agentId: string;
  readonly repo: RepoKey;
  readonly now: string;
  readonly publish: (issue: AgentIssue) => void;
}

export type ApplyOutcome = "imported" | "updated" | "unchanged" | "skipped";

const MAX_KEY_ATTEMPTS = 50;

const uniqueKey = (db: Database, agentId: string, number: number): string => {
  const base = `GH-${number}`;
  for (let attempt = 1; attempt <= MAX_KEY_ATTEMPTS; attempt += 1) {
    const key = attempt === 1 ? base : `${base}-${attempt}`;
    if (readIssueByKey(db, agentId, key) === null) return key;
  }
  return `${base}-${crypto.randomUUID().slice(0, 8)}`;
};

const markGone = (
  ctx: ApplyContext,
  link: LinkRecord,
  reason: GithubIssueGoneReason,
): AgentIssue | null => {
  saveLink(ctx.db, { ...link, goneAt: ctx.now, goneReason: reason });
  return link.issueId === null ? null : readIssueByIdOnly(ctx.db, link.issueId);
};

export const markLinkGone = (
  ctx: ApplyContext,
  link: LinkRecord,
  reason: GithubIssueGoneReason,
): void => {
  const issue = ctx.db.transaction(() => markGone(ctx, link, reason))();
  if (issue !== null) ctx.publish(issue);
};

export const applyRemoteIssue = (
  ctx: ApplyContext,
  remote: RemoteIssue,
  options: { readonly allowImport: boolean },
): ApplyOutcome => {
  if (remote.isPullRequest) return "skipped";
  const out: { published: AgentIssue[] } = { published: [] };
  const outcome = ctx.db.transaction((): ApplyOutcome => {
    let link = findActiveLink(ctx.db, ctx.projectId, ctx.repo, remote.number);
    if (link !== null && link.nodeId !== null && link.nodeId !== remote.nodeId) {
      const replaced = markGone(ctx, link, "replaced");
      if (replaced !== null) out.published.push(replaced);
      link = null;
    }
    if (link !== null) {
      if (link.issueId === null) {
        saveLink(ctx.db, { ...link, lastSeenAt: ctx.now });
        return "skipped";
      }
      const issue = readIssueByIdOnly(ctx.db, link.issueId);
      if (issue === null) return "skipped";
      const merged = mergeRemoteIssue({ issue, link, remote, now: ctx.now });
      if (merged.issue !== issue) updateIssueRow(ctx.db, merged.issue);
      saveLink(ctx.db, merged.link);
      if (!merged.visibleChange) return "unchanged";
      out.published.push(merged.issue);
      return "updated";
    }
    if (!options.allowImport || remote.state !== "open") return "skipped";
    const id = AgentIssueId.make(crypto.randomUUID());
    const key = uniqueKey(ctx.db, ctx.agentId, remote.number);
    const created: AgentIssue = {
      id,
      agentId: AgentId.make(ctx.agentId),
      key,
      link: formatIssueLink(key, id),
      title: remote.title,
      description: remote.body,
      state: "backlog",
      priority: "normal",
      assignee: { kind: "unassigned" },
      createdBy: "user",
      labels: [...remote.labels],
      externalUrl: remote.htmlUrl,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    };
    insertIssue(ctx.db, created);
    insertLink(ctx.db, {
      issueId: id,
      projectId: ctx.projectId,
      host: ctx.repo.host,
      owner: ctx.repo.owner,
      repo: ctx.repo.repo,
      number: remote.number,
      nodeId: remote.nodeId,
      remoteState: remote.state,
      remoteStateReason: null,
      remoteTitle: remote.title,
      remoteBody: remote.body,
      remoteLabels: remote.labels,
      baseTitle: remote.title,
      baseBody: remote.body,
      baseLabels: remote.labels,
      remoteUpdatedAt: remote.updatedAt,
      closedLocalState: null,
      lastSeenAt: ctx.now,
      goneAt: null,
      goneReason: null,
      dismissedAt: null,
    });
    const imported = readIssueByIdOnly(ctx.db, id);
    if (imported !== null) out.published.push(imported);
    return "imported";
  })();
  for (const issue of out.published) ctx.publish(issue);
  return outcome;
};
