import { describe, expect, test } from "bun:test";
import { ApprovalId, ThreadId } from "@scuttle/shared/ids";
import {
  buildWorkBoard,
  WORK_LANES,
  type WorkFacts,
} from "../../../src/components/work/workBoardModel.ts";
import { linkOf, makeAgent, makeDelegation, makeThread } from "../../support/workspaceFixtures.ts";
import { failedThread, makeInboxIssue, minutesAgo, NOW_MS } from "../inbox/inboxFixtures.ts";

const board = (facts: Partial<WorkFacts>, query = "") => {
  const lanes = buildWorkBoard(
    { agents: [], issues: [], threads: [], links: [], nowMs: NOW_MS, ...facts },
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
    const lanes = buildWorkBoard({ issues: [], nowMs: NOW_MS, ...facts });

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
