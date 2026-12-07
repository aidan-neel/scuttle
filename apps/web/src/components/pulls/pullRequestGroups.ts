import type { ForgeKind, PrWatch, PullRequest, Thread } from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";

export interface PullRequestEntry {
  readonly key: string;
  readonly projectId: ProjectId;
  readonly projectName: string;
  readonly forge: ForgeKind;
  readonly repo: string;
  readonly pull: PullRequest;
}

export type PullRequestGroupId = "ready" | "running" | "fixes" | "review" | "unknown" | "drafts";

export interface PullRequestGroup {
  readonly id: PullRequestGroupId;
  readonly label: string;
  readonly entries: ReadonlyArray<PullRequestEntry>;
}

export const PULL_REQUEST_GROUP_LABEL: Record<PullRequestGroupId, string> = {
  ready: "Ready to merge",
  running: "Checks running",
  fixes: "Needs fixes",
  review: "Waiting on review",
  unknown: "Open",
  drafts: "Drafts",
};

const GROUP_ORDER: ReadonlyArray<PullRequestGroupId> = [
  "ready",
  "running",
  "fixes",
  "review",
  "unknown",
  "drafts",
];

export const pullRequestKey = (projectId: ProjectId, number: number): string =>
  `${projectId}:${number}`;

export const pullRequestGroupId = (pull: PullRequest): PullRequestGroupId => {
  if (pull.isDraft) return "drafts";

  const status = pull.status;
  if (status.kind === "unknown") return "unknown";
  if (status.checks.failed > 0) return "fixes";
  if (status.mergeable === "conflicting") return "fixes";
  if (status.review === "changes-requested") return "fixes";
  if (status.checks.pending > 0) return "running";
  if (status.review === "review-required") return "review";

  return "ready";
};

const newestFirst = (a: PullRequestEntry, b: PullRequestEntry): number =>
  b.pull.updatedAt.localeCompare(a.pull.updatedAt);

export const groupPullRequests = (
  entries: ReadonlyArray<PullRequestEntry>,
): ReadonlyArray<PullRequestGroup> => {
  const buckets = new Map<PullRequestGroupId, Array<PullRequestEntry>>();
  for (const entry of entries) {
    const id = pullRequestGroupId(entry.pull);
    const bucket = buckets.get(id) ?? [];
    bucket.push(entry);
    buckets.set(id, bucket);
  }

  return GROUP_ORDER.flatMap((id) => {
    const bucket = buckets.get(id);
    if (bucket === undefined) return [];
    return [{ id, label: PULL_REQUEST_GROUP_LABEL[id], entries: bucket.toSorted(newestFirst) }];
  });
};

export const statusSummary = (pull: PullRequest): string => {
  if (pull.isDraft) return "Draft";

  const status = pull.status;
  if (status.kind === "unknown") return "Status unavailable";

  const { passed, failed, pending } = status.checks;
  const total = passed + failed + pending;
  if (failed > 0) return failed === 1 ? "1 check failed" : `${failed} checks failed`;
  if (status.mergeable === "conflicting") return `Conflicts with ${pull.baseBranch}`;
  if (status.review === "changes-requested") return "Changes requested";
  if (pending > 0) return `${passed} of ${total} checks passed`;
  if (status.review === "review-required") return "Review required";
  if (status.review === "approved") return total > 0 ? `${total} checks · Approved` : "Approved";
  if (total === 0) return "No checks";

  return total === 1 ? "1 check passed" : `${total} checks passed`;
};

export const findWatch = (
  watches: ReadonlyArray<PrWatch>,
  entry: PullRequestEntry,
): PrWatch | undefined =>
  watches.find(
    (watch) =>
      watch.projectId === entry.projectId &&
      watch.number === entry.pull.number &&
      watch.status === "watching",
  );

/** Only a worktree thread owns its branch; a local thread just records the project root's. */
export const findOriginThread = (
  threads: ReadonlyArray<Thread>,
  entry: PullRequestEntry,
): Thread | undefined =>
  threads.find(
    (thread) =>
      thread.runtime === "worktree" &&
      thread.projectId === entry.projectId &&
      thread.branch === entry.pull.headBranch,
  );
