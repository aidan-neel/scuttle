import { describe, expect, test } from "bun:test";
import {
  type AgentDelegation,
  type PendingApproval,
  type ThreadCheckpoint,
  type ThreadTurn,
  type ThreadVisualization,
  VisualizationId,
} from "@scuttle/contracts";
import { formatParentSteer } from "@scuttle/shared/crewSteer";
import { PARTIAL_WAKEUP_PROMPT } from "@scuttle/shared/partialWakeup";
import { AgentDelegationId, ApprovalId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  hiddenPermissionRequests,
  latestReplyTurn,
  leadConversationTurns,
  visibleConversationTurns,
} from "../../../src/components/thread/conversationTurns.ts";
import { briefTurnId } from "../../../src/components/thread/CrewBriefCard.tsx";
import { findPendingQuestion } from "../../../src/components/thread/questionModel.ts";
import {
  rewindableTurnIds,
  ThreadTurnList,
  unlinkedVisualizations,
} from "../../../src/components/thread/ThreadTurnList.tsx";
import {
  computeInitialVisibleStart,
  INITIAL_VISIBLE_TURNS,
} from "../../../src/components/thread/turnWindow.ts";
import { createTurnNotificationTracker } from "../../../src/lib/turnNotifications.ts";

const THREAD_ID = ThreadId.make("captain");
const MODEL = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "opus",
} as const;

const turn = (id: string, hour: number, overrides: Partial<ThreadTurn> = {}): ThreadTurn => ({
  id: TurnId.make(id),
  threadId: THREAD_ID,
  userMessage: `prompt ${id}`,
  assistantMessage: `reply ${id}`,
  thinkingText: "",
  status: "completed",
  startedAt: `2026-11-30T${hour}:00:00.000Z`,
  modelSelection: MODEL,
  activities: [],
  approvals: [],
  ...overrides,
});

const approval = (kind: PendingApproval["kind"]): PendingApproval => ({
  id: ApprovalId.make(`approval-${kind}`),
  threadId: THREAD_ID,
  turnId: TurnId.make("answer"),
  kind,
  title: kind === "permission" ? "Run deploy.sh?" : "Which port?",
  options: [{ id: "allow", label: "Allow" }],
  status: "pending",
  createdAt: "2026-11-30T11:00:00.000Z",
});

const delegation = (id: string, createdAt: string): AgentDelegation => ({
  id: AgentDelegationId.make(id),
  parentThreadId: THREAD_ID,
  childThreadId: ThreadId.make(`child-${id}`),
  role: "medium",
  kind: "task",
  title: id,
  brief: "prompt ask",
  modelSelection: MODEL,
  status: "waiting_parent",
  starting: false,
  bounceCount: 1,
  maxBounces: 3,
  createdAt,
});

const ask = turn("ask", 10);
const answer = turn("answer", 11, { origin: "bounce" });
const wake = turn("wake", 12, { origin: "system" });
const peer = turn("peer", 13, { origin: "agent" });
const all = [ask, answer, wake, peer];

const renderList = (allTurns: ReadonlyArray<ThreadTurn>) =>
  renderToStaticMarkup(
    createElement(ThreadTurnList, {
      providers: [],
      turns: visibleConversationTurns(allTurns),
      allTurns,
      threadId: THREAD_ID,
      scrollRef: { current: null },
      scrollHold: {
        isPinned: () => true,
        holdPlace: () => () => {},
        holdEnd: () => () => {},
        travelLeft: () => 0,
      },
      returnFocusId: "composer",
      onRespondApproval: async () => undefined,
    }),
  );

describe("visibleConversationTurns", () => {
  test("renders Markdown in a parent steer and keeps a human prompt as typed", () => {
    const message = "Check **the build** with `bun test`";
    const steer = renderList([turn("steer", 13, { origin: "agent", userMessage: message })]);
    const prompt = renderList([turn("prompt", 13, { userMessage: message })]);

    expect(steer).toMatch(/<p[^>]*>From The parent agent<\/p>/);
    expect(steer).not.toContain("data-steer");
    expect(steer).not.toContain("Steered by");
    expect(steer).toMatch(/<strong[^>]*>the build<\/strong>/);
    expect(steer).toMatch(/<code[^>]*>bun test<\/code>/);
    expect(prompt).toContain(message);
  });

  test("a parent steer reads as a steer and drops its transport line", () => {
    const html = renderList([
      turn("steer", 13, { origin: "agent", userMessage: formatParentSteer("Skip **the cache**.") }),
    ]);

    expect(html).toContain('data-steer=""');
    expect(html).toMatch(/<p[^>]*>Steered by The parent agent<\/p>/);
    expect(html).not.toContain("Message from your parent while you work");
    expect(html).toMatch(/<strong[^>]*>the cache<\/strong>/);
  });

  test("a human prompt that quotes the steer line is shown as typed", () => {
    const html = renderList([turn("typed", 13, { userMessage: formatParentSteer("Skip it.") })]);

    expect(html).toContain("Message from your parent while you work");
    expect(html).not.toContain("data-steer");
    expect(html).not.toContain("Steered by");
  });

  test("drops bounce turns and keeps user, system, and agent turns in order", () => {
    expect(visibleConversationTurns(all)).toEqual([ask, wake, peer]);
  });

  test("shows only the user's note of a bounce turn, as a reply without a prompt", () => {
    const html = renderList([
      ask,
      turn("noted", 11, {
        origin: "bounce",
        assistantMessage: "Use port 4100. <user_note>PR 12 is merged.</user_note>",
        userNote: "PR 12 is merged.",
        thinkingText: "Secret thought",
      }),
    ]);

    expect(html).toContain("PR 12 is merged.");
    expect(html).not.toContain("Use port 4100.");
    expect(html).not.toContain("prompt noted");
    expect(html).not.toContain("Secret thought");
  });

  test("leaves the visible window and the brief turn unaffected by leading bounce turns", () => {
    const hidden = Array.from({ length: 5 }, (_, i) => turn(`b${i}`, 11, { origin: "bounce" }));
    const shown = Array.from({ length: INITIAL_VISIBLE_TURNS }, (_, i) => turn(`t${i}`, 12));
    const visible = visibleConversationTurns([...hidden, ...shown]);
    expect(computeInitialVisibleStart(visible.length, INITIAL_VISIBLE_TURNS)).toBe(0);
    expect(briefTurnId(visibleConversationTurns([answer, ask]), delegation("d", ""))).toBe("ask");
  });
});

describe("leadConversationTurns", () => {
  const partial = (overrides: Partial<ThreadTurn> = {}) =>
    turn("partial", 12, {
      origin: "system",
      userMessage: PARTIAL_WAKEUP_PROMPT,
      assistantMessage: "",
      ...overrides,
    });
  const shown = (candidate: ThreadTurn, checkpoints: ReadonlyArray<ThreadCheckpoint> = []) =>
    leadConversationTurns({ turns: [ask, candidate], checkpoints }).includes(candidate);

  test("leaves out a wake-up that has said nothing while other workers run", () => {
    expect(shown(partial())).toBe(false);
    expect(shown(partial({ status: "running" }))).toBe(false);
    expect(shown(answer)).toBe(false);
  });

  test("shows the last wake-up as work in progress and drops it if it ends without a word", () => {
    const userMessage = "Scuttle woke you: every worker has settled.";
    expect(shown(partial({ userMessage, status: "running" }))).toBe(true);
    expect(shown(partial({ userMessage }))).toBe(false);
    expect(shown(partial({ userMessage, assistantMessage: "The tabs are fixed." }))).toBe(true);
  });

  test("leaves the avatar on the last reply until a wake-up speaks", () => {
    const running = partial({ status: "running", userMessage: "Scuttle woke you: all done." });
    expect(latestReplyTurn([ask, running])).toBe(ask);
    const speaking = { ...running, assistantMessage: "The tabs are fixed." };
    expect(latestReplyTurn([ask, speaking])).toBe(speaking);
  });

  test("keeps every wake-up that holds something for the user", () => {
    expect(shown(partial({ assistantMessage: "The cache fix landed." }))).toBe(true);
    expect(shown(partial({ status: "running", approvals: [approval("permission")] }))).toBe(true);
    expect(shown(partial({ status: "failed" }))).toBe(true);
    expect(shown(partial({ status: "interrupted" }))).toBe(true);
    expect(shown(turn("wake", 12, { origin: "system", assistantMessage: "" }))).toBe(true);
    expect(shown(partial({ origin: "user" }))).toBe(true);
    const checkpoint = {
      id: "checkpoint",
      threadId: THREAD_ID,
      turnId: TurnId.make("partial"),
      ordinal: 1,
      ref: "ref",
      commitOid: "oid",
      filesChanged: 2,
      insertions: 4,
      deletions: 0,
      createdAt: "2026-11-30T12:00:00.000Z",
    };
    expect(shown(partial(), [checkpoint])).toBe(true);
    expect(shown(partial(), [{ ...checkpoint, filesChanged: 0 }])).toBe(false);
  });
});

describe("pending requests on a bounce turn", () => {
  const running = (kind: PendingApproval["kind"]) =>
    turn("answer", 11, { origin: "bounce", status: "running", approvals: [approval(kind)] });

  test("shows a permission card without the bounce turn around it", () => {
    const html = renderList([running("permission")]);
    expect(html).toContain("Run deploy.sh?");
    expect(html).not.toContain("reply answer");
  });

  test("leaves a question to the question panel, which reads every turn", () => {
    const turns = [ask, running("question")];
    expect(hiddenPermissionRequests(turns)).toEqual([]);
    expect(findPendingQuestion(turns)?.title).toBe("Which port?");
  });

  test("ignores requests that a visible turn renders and requests of settled turns", () => {
    expect(
      hiddenPermissionRequests([
        turn("ask", 10, { status: "running", approvals: [approval("permission")] }),
        { ...running("permission"), status: "interrupted" },
      ]),
    ).toEqual([]);
  });
});

describe("bounce turns elsewhere", () => {
  test("a message after a bounce turn rewinds to the bounce turn's checkpoint", () => {
    const checkpoint = (id: string, ordinal: number) => ({
      id: `cp-${id}`,
      threadId: THREAD_ID,
      turnId: TurnId.make(id),
      ordinal,
      commitOid: "abc",
      ref: "refs/scuttle/cp",
      filesChanged: 0,
      insertions: 0,
      deletions: 0,
      createdAt: "2026-11-30T11:00:00.000Z",
    });
    expect([...rewindableTurnIds([ask, answer, peer], [checkpoint("answer", 2)])]).toEqual([
      TurnId.make("peer"),
    ]);
    expect([...rewindableTurnIds([ask, answer, peer], [checkpoint("ask", 1)])]).not.toContain(
      TurnId.make("peer"),
    );
  });

  test("a visualization drawn in a bounce turn stays out of the list's unlinked ones", () => {
    const viz: ThreadVisualization = {
      id: VisualizationId.make("viz"),
      threadId: THREAD_ID,
      turnId: answer.id,
      title: "Ports",
      spec: { mode: "sandbox", title: "Ports", html: "<p>4100</p>" },
      createdAt: "2026-11-30T11:00:00.000Z",
      updatedAt: "2026-11-30T11:00:00.000Z",
    };
    expect(unlinkedVisualizations(all, [viz])).toEqual([]);
  });

  test("a finished bounce turn does not notify, and its approval does", () => {
    const tracker = createTurnNotificationTracker();
    const ctx = { activeThreadId: null, threads: [], isWindowFocused: () => false };
    const finish = (finished: ThreadTurn) =>
      tracker.evaluateEvents(
        [
          { kind: "turn.upserted", turn: { ...finished, status: "running" } },
          { kind: "turn.upserted", turn: finished },
        ],
        ctx,
      );
    expect(finish(answer)).toHaveLength(0);
    expect(finish(turn("noted", 11, { origin: "bounce", userNote: "Merged." }))).toMatchObject([
      { body: "Merged." },
    ]);
    expect(finish(wake)).toHaveLength(1);
    expect(
      tracker.evaluateEvents([{ kind: "approval.updated", approval: approval("permission") }], ctx),
    ).toHaveLength(1);
  });
});
