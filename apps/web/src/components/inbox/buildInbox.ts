import type {
  AgentIssue,
  DelegationLink,
  PendingApproval,
  ReviewSummary,
  Thread,
} from "@scuttle/contracts";
import { isActiveDelegationStatus } from "@scuttle/contracts";
import {
  findOriginThread,
  type PullRequestEntry,
  pullRequestGroupId,
} from "@/components/pulls/pullRequestGroups.ts";
import { reviewOutcome } from "@/components/reviews/reviewModel.ts";
import { isQuestionApproval } from "@/components/thread/questionModel.ts";
import { approvalRisk } from "./commandRisk.ts";
import { askKeyOf, type InboxItem, type PullItem } from "./inboxModel.ts";
import type { InboxSources } from "./inboxSources.ts";

export interface InboxFacts {
  readonly threads: ReadonlyArray<Thread>;
  readonly links: ReadonlyArray<DelegationLink>;
  readonly issues: ReadonlyArray<AgentIssue>;
  readonly pulls: ReadonlyArray<PullRequestEntry>;
  readonly reviews: ReadonlyArray<ReviewSummary>;
  /** Requests already read, by approval id. */
  readonly asks: ReadonlyMap<string, PendingApproval>;
  readonly sources: InboxSources;
  readonly nowMs: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const ISSUE_WEIGHT: Record<AgentIssue["priority"], number> = {
  urgent: 2,
  high: 1,
  normal: 0,
  low: 0,
  none: 0,
};

const READINESS = {
  ready: "mergeable",
  fixes: "fixes",
  review: "review",
} as const;

export const isOpenThread = (thread: Thread, nowMs: number): boolean =>
  thread.settledAt === undefined &&
  thread.archivedAt === undefined &&
  (thread.snoozedUntil === undefined || Date.parse(thread.snoozedUntil) <= nowMs);

const crewSizes = (links: ReadonlyArray<DelegationLink>): ReadonlyMap<string, number> => {
  const sizes = new Map<string, number>();
  for (const link of links) {
    if (!isActiveDelegationStatus(link.status)) continue;
    sizes.set(link.parentThreadId, (sizes.get(link.parentThreadId) ?? 0) + 1);
  }
  return sizes;
};

const askItem = (
  { thread, subject }: { readonly thread: Thread; readonly subject: string },
  approvalId: string,
  blocking: number,
  { asks, sources }: Pick<InboxFacts, "asks" | "sources">,
): InboxItem => {
  const approval = asks.get(approvalId);
  const base = { id: `ask:${approvalId}`, lane: "priority", blocking, stamp: approvalId } as const;
  if (approval === undefined) {
    return {
      ...base,
      kind: "unread",
      since: thread.updatedAt,
      askKey: approvalId,
      thread,
      subject,
    };
  }
  const since = approval.createdAt;
  if (isQuestionApproval(approval)) {
    return { ...base, kind: "question", since, askKey: approvalId, thread, subject, approval };
  }

  const risk = sources.riskOf?.(approvalId) ?? approvalRisk(approval);
  return {
    ...base,
    kind: "approval",
    since,
    askKey: askKeyOf(approval),
    thread,
    subject,
    approval,
    risk,
  };
};

const threadItems = (facts: InboxFacts): ReadonlyArray<InboxItem> => {
  const sizes = crewSizes(facts.links);
  const tasks = new Map(facts.links.map((link) => [link.childThreadId, link.title.trim()]));
  const paused = new Map(
    facts.sources.budget?.pauses.map((pause) => [pause.approval.id, pause] as const) ?? [],
  );

  return facts.threads.flatMap((thread): ReadonlyArray<InboxItem> => {
    if (!isOpenThread(thread, facts.nowMs)) return [];
    const blocking = (sizes.get(thread.id) ?? 0) + (thread.worker === undefined ? 0 : 1);
    const waitingOn = thread.status.kind === "needs-input" ? thread.status.approvalId : null;
    const pause = waitingOn === null ? undefined : paused.get(waitingOn);
    const subject = tasks.get(thread.id) || thread.title;

    if (pause !== undefined) {
      return [
        {
          kind: "budget",
          id: `ask:${pause.approval.id}`,
          lane: "priority",
          blocking,
          since: pause.budget.pausedAt,
          stamp: pause.approval.id,
          askKey: thread.id,
          thread,
          subject,
          pause,
        },
      ];
    }
    if (waitingOn !== null) return [askItem({ thread, subject }, waitingOn, blocking, facts)];
    if (thread.status.kind !== "error") return [];

    const stale = facts.nowMs - Date.parse(thread.updatedAt) > DAY_MS;
    const message = thread.status.message.trim();
    return [
      {
        kind: "failed",
        id: `failed:${thread.id}`,
        lane: stale ? "other" : "priority",
        blocking,
        since: thread.updatedAt,
        stamp: thread.updatedAt,
        askKey: message.length === 0 ? thread.id : message,
        thread,
        subject,
        message,
      },
    ];
  });
};

const issueItem = (issue: AgentIssue): InboxItem => ({
  kind: "issue",
  id: `issue:${issue.id}`,
  lane: "priority",
  blocking: ISSUE_WEIGHT[issue.priority],
  since: issue.updatedAt,
  stamp: issue.updatedAt,
  askKey: issue.id,
  issue,
});

const pullItem = (
  entry: PullRequestEntry,
  threads: ReadonlyArray<Thread>,
): ReadonlyArray<PullItem> => {
  const group = pullRequestGroupId(entry.pull);
  if (group !== "ready" && group !== "fixes" && group !== "review") return [];
  const readiness = READINESS[group];
  const thread = findOriginThread(threads, entry);
  // A pull request from outside Scuttle is worth seeing, never worth interrupting for.
  const lane = thread !== undefined && readiness === "mergeable" ? "priority" : "other";

  return [
    {
      kind: "pull",
      id: `pull:${entry.key}`,
      lane,
      blocking: 0,
      since: entry.pull.updatedAt,
      stamp: `${entry.pull.updatedAt}:${readiness}`,
      askKey: entry.key,
      entry,
      readiness,
      thread,
    },
  ];
};

const reviewItem = (review: ReviewSummary): InboxItem => ({
  kind: "review",
  id: `review:${review.id}`,
  lane: "other",
  blocking: 0,
  since: review.updatedAt,
  stamp: review.updatedAt,
  askKey: review.id,
  review,
});

export const buildInbox = (facts: InboxFacts): ReadonlyArray<InboxItem> => [
  ...threadItems(facts),
  ...facts.issues.filter((issue) => issue.state === "needs_you").map(issueItem),
  ...facts.pulls.flatMap((entry) => pullItem(entry, facts.threads)),
  ...facts.reviews.filter((review) => reviewOutcome(review) === "findings").map(reviewItem),
];
