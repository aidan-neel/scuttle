import type { AgentIssue, PendingApproval, ReviewSummary, Thread } from "@scuttle/contracts";
import type { PullRequestEntry } from "@/components/pulls/pullRequestGroups.ts";
import { compareIsoAsc } from "@/lib/collections.ts";
import type { RiskTier } from "./commandRisk.ts";
import type { BudgetPause } from "./inboxSources.ts";

export type InboxClass = "approval" | "question" | "review" | "stalled";
export type InboxLane = "priority" | "other";

interface InboxItemBase {
  readonly id: string;
  readonly lane: InboxLane;
  /** Work that waits behind this item, such as a lead's crew or an urgent issue. */
  readonly blocking: number;
  readonly since: string;
  /** Changes when the item asks something new, so a hidden item comes back. */
  readonly stamp: string;
  /** Items with the same key ask for the same thing and take one verdict. */
  readonly askKey: string;
}

interface ThreadItemBase extends InboxItemBase {
  readonly thread: Thread;
  /** What the thread is working on. A worker goes by its task, not its key. */
  readonly subject: string;
}

export interface ApprovalItem extends ThreadItemBase {
  readonly kind: "approval";
  readonly approval: PendingApproval;
  readonly risk: RiskTier;
}

export interface QuestionItem extends ThreadItemBase {
  readonly kind: "question";
  readonly approval: PendingApproval;
}

/** The thread waits, but its request has not loaded or could not be read. */
export interface UnreadItem extends ThreadItemBase {
  readonly kind: "unread";
}

export interface IssueItem extends InboxItemBase {
  readonly kind: "issue";
  readonly issue: AgentIssue;
}

export interface PullItem extends InboxItemBase {
  readonly kind: "pull";
  readonly entry: PullRequestEntry;
  readonly readiness: "mergeable" | "fixes" | "review";
  readonly thread: Thread | undefined;
}

export interface ReviewItem extends InboxItemBase {
  readonly kind: "review";
  readonly review: ReviewSummary;
}

export interface FailedItem extends ThreadItemBase {
  readonly kind: "failed";
  readonly message: string;
}

export interface BudgetItem extends ThreadItemBase {
  readonly kind: "budget";
  readonly pause: BudgetPause;
}

export type InboxItem =
  | ApprovalItem
  | QuestionItem
  | UnreadItem
  | IssueItem
  | PullItem
  | ReviewItem
  | FailedItem
  | BudgetItem;

/** One row: the item shown, and every item its verdict applies to. */
export interface InboxEntry {
  readonly id: string;
  readonly item: InboxItem;
  readonly members: ReadonlyArray<InboxItem>;
}

const CLASS_OF: Record<InboxItem["kind"], InboxClass> = {
  approval: "approval",
  question: "question",
  unread: "question",
  issue: "question",
  pull: "review",
  review: "review",
  failed: "stalled",
  budget: "stalled",
};

const CLASS_RANK: Record<InboxClass, number> = {
  approval: 0,
  question: 1,
  review: 2,
  stalled: 3,
};

export const inboxClassOf = (item: InboxItem): InboxClass => CLASS_OF[item.kind];

/** Cost of delay: an agent stopped mid-turn, then what else it holds up, then the longest wait. */
export const compareInboxItems = (a: InboxItem, b: InboxItem): number =>
  CLASS_RANK[inboxClassOf(a)] - CLASS_RANK[inboxClassOf(b)] ||
  b.blocking - a.blocking ||
  compareIsoAsc(a.since, b.since) ||
  a.id.localeCompare(b.id);

export const groupInboxItems = (items: ReadonlyArray<InboxItem>): ReadonlyArray<InboxEntry> => {
  const groups = new Map<string, InboxItem[]>();
  for (const item of items.toSorted(compareInboxItems)) {
    const key = `${item.kind}:${item.askKey}`;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [item]);
    else group.push(item);
  }

  return [...groups.values()].flatMap((members) => {
    const item = members[0];
    return item === undefined ? [] : [{ id: item.id, item, members }];
  });
};

export const splitInbox = (
  items: ReadonlyArray<InboxItem>,
): Record<InboxLane, ReadonlyArray<InboxEntry>> => ({
  priority: groupInboxItems(items.filter((item) => item.lane === "priority")),
  other: groupInboxItems(items.filter((item) => item.lane === "other")),
});

export const threadOf = (item: InboxItem): Thread | null => {
  switch (item.kind) {
    case "issue":
    case "review":
      return null;
    case "pull":
      return item.thread ?? null;
    default:
      return item.thread;
  }
};

/** Some agents title a request with its command, which the row already prints in full. */
const approvalTitle = ({ title, command }: PendingApproval): string => {
  if (title === "Approve ExitPlanMode") return "Approve plan";
  return title.trim() === command?.trim() ? "Run command" : title;
};

export const inboxTitle = (item: InboxItem): string => {
  switch (item.kind) {
    case "approval":
      return approvalTitle(item.approval);
    case "question":
    case "unread":
      return item.subject;
    case "issue":
      return item.issue.title;
    case "pull":
      return item.entry.pull.title;
    case "review":
      return item.review.title;
    case "failed":
      return item.subject;
    case "budget":
      return item.subject;
  }
};

/** Beside the title: how many agents share the ask, or which work a lone approval belongs to. */
export const inboxContext = ({ item, members }: InboxEntry): string | null => {
  if (members.length > 1) return `${members.length} agents`;
  return item.kind === "approval" ? item.subject : null;
};

const EXACT_SPACE = /\s+/g;

export const askKeyOf = (approval: PendingApproval): string => {
  const command = approval.command?.trim() ?? "";
  if (command.length === 0) return approval.id;
  const options = approval.options.map((option) => option.id).join(",");
  return `${approval.title}\n${command.replace(EXACT_SPACE, " ")}\n${options}`;
};
