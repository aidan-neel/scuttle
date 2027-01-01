import {
  type AgentIssue,
  DEFAULT_RUN_CAPS,
  type PendingApproval,
  type ReviewSummary,
  type RunBudgetPause,
  type Thread,
} from "@scuttle/contracts";
import {
  AgentId,
  AgentIssueId,
  ApprovalId,
  ProjectId,
  ReviewId,
  ThreadId,
  TurnId,
} from "@scuttle/shared/ids";
import { buildInbox, type InboxFacts } from "../../../src/components/inbox/buildInbox.ts";
import type { InboxItem } from "../../../src/components/inbox/inboxModel.ts";
import { type BudgetPause, NO_INBOX_SOURCES } from "../../../src/components/inbox/inboxSources.ts";
import { makeThread } from "../../support/workspaceFixtures.ts";

export const NOW_MS = Date.parse("2026-12-31T12:00:00.000Z");
export const minutesAgo = (minutes: number) => new Date(NOW_MS - minutes * 60_000).toISOString();

export const makeAsk = (
  id: string,
  command: string,
  overrides: Partial<PendingApproval> = {},
): PendingApproval => ({
  id: ApprovalId.make(id),
  threadId: ThreadId.make(`thread-${id}`),
  turnId: TurnId.make(`turn-${id}`),
  kind: "permission",
  title: "Run command",
  command,
  options: [
    { id: "accept", label: "Allow" },
    { id: "decline", label: "Deny" },
  ],
  status: "pending",
  createdAt: minutesAgo(10),
  ...overrides,
});

export const makeQuestion = (id: string, overrides: Partial<PendingApproval> = {}) =>
  makeAsk(id, "", {
    kind: "question",
    title: "Which database?",
    options: [
      { id: "sqlite", label: "SQLite" },
      { id: "postgres", label: "Postgres" },
    ],
    ...overrides,
  });

export const makePause = (id: string, overrides: Partial<RunBudgetPause> = {}): BudgetPause => {
  const budget: RunBudgetPause = {
    kind: "budget_paused",
    cap: "spend",
    used: 25.4,
    limit: 25,
    pausedAt: minutesAgo(2),
    usage: { spendUsd: 25.4, turns: 12, reviewRounds: 1, activeWorkers: 0 },
    caps: DEFAULT_RUN_CAPS,
    ...overrides,
  };
  const options = ["Continue", "Stop"].map((label) => ({ id: label, label }));
  const approval = makeQuestion(id, {
    title: "Run paused",
    options,
    questions: [{ id: "continue", question: "Continue?", options, allowCustom: true }],
    budget,
  });
  return { approval, budget };
};

export const askingThread = (approval: PendingApproval, overrides: Partial<Thread> = {}) =>
  makeThread(approval.threadId, {
    status: { kind: "needs-input", approvalId: approval.id },
    updatedAt: approval.createdAt,
    ...overrides,
  });

export const failedThread = (id: string, message: string, updatedAt = minutesAgo(5)) =>
  makeThread(id, { status: { kind: "error", message }, updatedAt });

export const makeInboxIssue = (overrides: Partial<AgentIssue> = {}): AgentIssue => ({
  id: AgentIssueId.make("issue-1"),
  agentId: AgentId.make("agent-1"),
  key: "QA-1",
  title: "Pick a retention window",
  description: "",
  state: "needs_you",
  priority: "normal",
  assignee: { kind: "agent", agentId: AgentId.make("agent-1") },
  createdBy: "agent",
  labels: [],
  createdAt: minutesAgo(60),
  updatedAt: minutesAgo(30),
  ...overrides,
});

export const makeReview = (
  total: number,
  overrides: Partial<ReviewSummary> = {},
): ReviewSummary => ({
  id: ReviewId.make("review-1"),
  projectId: ProjectId.make("p1"),
  projectName: "Scuttle",
  title: "Review of parser",
  target: { kind: "uncommitted", stagedOnly: false },
  mode: "flash",
  budget: "medium",
  modelSelection: null,
  trigger: "manual",
  status: "passed",
  stage: "completed",
  findingCounts: { high: 0, medium: total, low: 0, info: 0, total },
  metrics: {
    filesReviewed: 3,
    filesOmitted: 0,
    unitsTotal: 3,
    unitsCompleted: 3,
    candidatesFound: total,
    candidatesVerified: total,
    candidatesRefuted: 0,
    durationMs: 1_000,
    modelCalls: 4,
  },
  createdAt: minutesAgo(40),
  updatedAt: minutesAgo(35),
  ...overrides,
});

export const inboxOf = (facts: Partial<InboxFacts>): ReadonlyArray<InboxItem> =>
  buildInbox({
    threads: [],
    links: [],
    issues: [],
    pulls: [],
    reviews: [],
    asks: new Map(),
    sources: NO_INBOX_SOURCES,
    nowMs: NOW_MS,
    ...facts,
  });

export const asksOf = (...approvals: ReadonlyArray<PendingApproval>) =>
  new Map(approvals.map((approval) => [approval.id as string, approval]));
