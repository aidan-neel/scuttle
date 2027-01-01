import { describe, expect, test } from "bun:test";
import { ApprovalId, ThreadId } from "@scuttle/shared/ids";
import {
  buildWorkBoard,
  WORK_LANES,
  type WorkFacts,
} from "../../../src/components/work/workBoardModel.ts";
import { linkOf, makeAgent, makeDelegation, makeThread } from "../../support/workspaceFixtures.ts";
import { boardDecisions, decisionBadge } from "../../../src/components/work/workDecisions.ts";
import { makeEntry } from "../../support/pullRequestFixtures.ts";
import {
  asksOf,
  askingThread,
  failedThread,
  inboxOf,
  makeAsk,
  makeInboxIssue,
  makeReview,
  minutesAgo,
  NOW_MS,
} from "../inbox/inboxFixtures.ts";

const board = (facts: Partial<WorkFacts>, query = "") => {
  const lanes = buildWorkBoard(
    { agents: [], issues: [], threads: [], links: [], decisions: [], nowMs: NOW_MS, ...facts },
    query,
  );
  return Object.fromEntries(
    WORK_LANES.map(({ id }) => [id, lanes[id].map((card) => card.id)] as const).filter(
      ([, cards]) => cards.length > 0,
    ),
  );
};

const RUNNING = { kind: "running", startedAt: minutesAgo(1), phase: "working" } as const;

const worktree = (id: string, overrides = {}) =>
  makeThread(id, { runtime: "worktree", branch: `scuttle/${id}`, ...overrides });

const crew = (childId: string, status: Parameters<typeof linkOf>[1]) =>
  linkOf(
    makeDelegation(childId, {
      parentThreadId: ThreadId.make("lead"),
      childThreadId: ThreadId.make(childId),
    }),
    status,
  );

describe("buildWorkBoard", () => {
  test("lays the lanes out in the order work moves", () => {
    expect(WORK_LANES.map((lane) => lane.label)).toEqual([
      "Queued",
      "Building",
      "Needs review",
      "Blocked",
      "Done",
    ]);
  });

  test("files threads by their live state", () => {
    expect(
      board({
        threads: [
          worktree("run", { status: RUNNING }),
          worktree("idle"),
          failedThread("broken", "Exited"),
          worktree("settled", { settledAt: minutesAgo(5) }),
          worktree("ancient", { settledAt: minutesAgo(60 * 24 * 8) }),
          makeThread("chat"),
        ],
      }),
    ).toEqual({
      building: ["thread:run"],
      review: ["thread:idle"],
      blocked: ["thread:broken"],
      done: ["thread:settled"],
    });
  });

  test("an issue takes in its own thread and follows it", () => {
    const issue = makeInboxIssue({
      state: "todo",
      assignedThreadId: ThreadId.make("run"),
    });

    expect(
      board({
        issues: [issue],
        threads: [worktree("run", { status: RUNNING })],
      }),
    ).toEqual({ building: ["issue:issue-1"] });
  });

  test("an agent's own chat does not move the issues assigned to it", () => {
    const issue = makeInboxIssue({ state: "todo", assignedThreadId: ThreadId.make("lead") });
    const lead = makeThread("lead", { status: RUNNING });

    expect(
      board({ agents: [makeAgent("agent-1", "lead")], issues: [issue], threads: [lead] }),
    ).toEqual({ queued: ["issue:issue-1"], building: ["thread:lead"] });
  });

  test("a crew that needs the reader blocks the card, and its workers get no card", () => {
    const facts = {
      agents: [makeAgent("agent-1", "lead")],
      threads: [
        makeThread("lead"),
        makeThread("w1", {
          spawned: true,
          status: { kind: "needs-input", approvalId: ApprovalId.make("a") },
        }),
        makeThread("w2", { spawned: true, status: RUNNING }),
      ],
      links: [crew("w1", "running"), crew("w2", "running")],
    } as const;
    const lanes = buildWorkBoard({ issues: [], decisions: [], nowMs: NOW_MS, ...facts });

    expect(lanes.building).toEqual([]);
    expect(lanes.blocked.map((card) => [card.id, card.reason])).toEqual([
      ["thread:lead", "Crew needs you"],
    ]);
    expect(lanes.blocked[0]?.crew.map(({ ring }) => ring)).toEqual(["needs-input", "working"]);
  });

  test("filters by title and branch", () => {
    const threads = [worktree("alpha"), worktree("beta")];
    expect(board({ threads }, "scuttle/be")).toEqual({ review: ["thread:beta"] });
  });
});

describe("decisions on the board", () => {
  const MERGEABLE = {
    kind: "known",
    checks: { passed: 4, failed: 0, pending: 0 },
    mergeable: "mergeable",
    review: "approved",
    additions: 5,
    deletions: 1,
    changedFiles: 2,
  } as const;

  const placed = (facts: Parameters<typeof inboxOf>[0], links: WorkFacts["links"] = []) => {
    const decisions = boardDecisions(inboxOf({ ...facts, links }));
    const lanes = buildWorkBoard({
      agents: [],
      issues: facts.issues ?? [],
      threads: facts.threads ?? [],
      links,
      decisions,
      nowMs: NOW_MS,
    });
    return WORK_LANES.flatMap(({ id }) =>
      lanes[id].map((card) => [
        id,
        card.id,
        card.decisions.map((entry) => decisionBadge(entry).label),
      ]),
    );
  };

  test("a request sits on the card of the thread that asked", () => {
    const ask = makeAsk("a", "bun install");
    expect(placed({ threads: [askingThread(ask)], asks: asksOf(ask) })).toEqual([
      ["blocked", `thread:${ask.threadId}`, ["Approval"]],
    ]);
  });

  test("a worker's request sits on its lead's card", () => {
    const ask = makeAsk("a", "bun install", { threadId: ThreadId.make("w1") });
    const threads = [makeThread("lead", { status: RUNNING }), askingThread(ask, { spawned: true })];
    expect(placed({ threads, asks: asksOf(ask) }, [crew("w1", "running")])).toEqual([
      ["blocked", "thread:lead", ["Approval"]],
    ]);
  });

  test("a failed worker leaves a running lead where it is", () => {
    const threads = [
      makeThread("lead", { status: RUNNING }),
      { ...failedThread("w1", "Exited"), spawned: true },
    ];
    expect(placed({ threads }, [crew("w1", "running")])).toEqual([
      ["building", "thread:lead", ["Failed"]],
    ]);
  });

  test("a merge-ready pull request brings its finished thread back to review", () => {
    const entry = makeEntry(7, { status: MERGEABLE, headBranch: "scuttle/x" });
    const origin = worktree("x", { projectId: entry.projectId, settledAt: minutesAgo(5) });
    expect(placed({ threads: [origin], pulls: [entry] })).toEqual([
      ["review", "thread:x", ["Ready to merge"]],
    ]);
  });

  test("findings sit on the card of the thread that wrote the code", () => {
    const origin = worktree("x", { worktreePath: "/work/x" });
    expect(
      placed({ threads: [origin], reviews: [makeReview(2, { worktreePath: "/work/x" })] }),
    ).toEqual([["review", "thread:x", ["2 findings"]]]);
  });

  test("findings with no thread get their own card, and a pull request from elsewhere gets none", () => {
    expect(
      placed({ reviews: [makeReview(2)], pulls: [makeEntry(9, { status: MERGEABLE })] }),
    ).toEqual([["review", "decision:review:review-1", ["2 findings"]]]);
  });
});
