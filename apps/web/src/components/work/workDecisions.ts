import {
  groupInboxItems,
  type InboxEntry,
  type InboxItem,
  inboxTitle,
  threadOf,
} from "@/components/inbox/inboxModel.ts";
import type { RingStatus } from "@/components/ui/StatusRing.tsx";

export interface DecisionBadge {
  readonly label: string;
  readonly ring: RingStatus;
}

/** A pull request nobody here opened waits on its own page, not on the board. */
export const boardDecisions = (items: ReadonlyArray<InboxItem>): ReadonlyArray<InboxEntry> =>
  groupInboxItems(
    items.filter((item) => item.lane === "priority" || item.kind !== "pull" || item.thread),
  );

/** A change that is ready to look at, unlike an agent that has stopped. */
export const isReviewDecision = ({ item }: InboxEntry): boolean =>
  item.kind === "review" || item.kind === "pull";

export const decisionThreadIds = (entry: InboxEntry): ReadonlyArray<string> =>
  entry.members.flatMap((item) => threadOf(item)?.id ?? []);

export const decisionTitle = (item: InboxItem): string =>
  item.kind === "approval" ? item.subject : inboxTitle(item);

export const decisionProject = (item: InboxItem): string | null => {
  switch (item.kind) {
    case "issue":
      return null;
    case "pull":
      return item.entry.projectName;
    case "review":
      return item.review.projectName;
    default:
      return item.thread.projectName;
  }
};

const PULL_BADGE = {
  mergeable: { label: "Ready to merge", ring: "ready" },
  fixes: { label: "Needs fixes", ring: "failed" },
  review: { label: "Review required", ring: "needs-input" },
} as const satisfies Record<string, DecisionBadge>;

export const decisionBadge = ({ item }: InboxEntry): DecisionBadge => {
  switch (item.kind) {
    case "approval":
      return { label: "Approval", ring: "needs-input" };
    case "question":
      return { label: "Question", ring: "needs-input" };
    case "issue":
    case "unread":
      return { label: "Needs you", ring: "needs-input" };
    case "budget":
      return { label: "Paused", ring: "needs-input" };
    case "failed":
      return { label: "Failed", ring: "failed" };
    case "pull":
      return PULL_BADGE[item.readiness];
    case "review": {
      const { total } = item.review.findingCounts;
      return { label: total === 1 ? "1 finding" : `${total} findings`, ring: "needs-input" };
    }
  }
};
