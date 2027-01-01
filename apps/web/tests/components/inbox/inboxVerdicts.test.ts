import { describe, expect, mock, test } from "bun:test";
import type { InboxItem } from "../../../src/components/inbox/inboxModel.ts";
import { resumeInput } from "../../../src/components/inbox/approvalFacts.ts";
import { type BudgetPause, NO_INBOX_SOURCES } from "../../../src/components/inbox/inboxSources.ts";
import {
  findVerdict,
  inboxCommandFor,
  verdictActions,
} from "../../../src/components/inbox/inboxVerdicts.ts";
import { runVerdict, type VerdictDeps } from "../../../src/components/inbox/runVerdict.ts";
import { makeDetail, makeThread, makeTurn } from "../../support/workspaceFixtures.ts";
import {
  asksOf,
  askingThread,
  failedThread,
  inboxOf,
  makeAsk,
  makeInboxIssue,
  makePause,
  makeQuestion,
  makeReview,
} from "./inboxFixtures.ts";

const press = (key: string, overrides = {}) =>
  inboxCommandFor({
    key,
    modified: false,
    composing: false,
    repeat: false,
    inField: false,
    ...overrides,
  });

const only = (items: ReadonlyArray<InboxItem>): InboxItem => {
  const [item] = items;
  if (item === undefined || items.length !== 1) throw new Error(`Got ${items.length} items.`);
  return item;
};

const approvalItem = (command: string, overrides = {}) => {
  const ask = makeAsk("a", command, overrides);
  return only(inboxOf({ threads: [askingThread(ask)], asks: asksOf(ask) }));
};

const questionItem = (overrides = {}) => {
  const ask = makeQuestion("q", overrides);
  return only(inboxOf({ threads: [askingThread(ask)], asks: asksOf(ask) }));
};

const failedItem = () => only(inboxOf({ threads: [failedThread("f", "Exited")] }));
const issueItem = () => only(inboxOf({ issues: [makeInboxIssue()] }));

describe("inboxCommandFor", () => {
  test.each([
    ["j", { kind: "move", step: 1 }],
    ["k", { kind: "move", step: -1 }],
    ["a", { kind: "verdict", verdict: "approve" }],
    ["e", { kind: "verdict", verdict: "edit" }],
    ["r", { kind: "verdict", verdict: "retry" }],
    ["x", { kind: "verdict", verdict: "reject" }],
    ["h", { kind: "verdict", verdict: "snooze" }],
  ] as const)("%s gives its command, with Caps Lock too", (key, command) => {
    expect(press(key)).toEqual(command);
    expect(press(key.toUpperCase())).toEqual(command);
  });

  test("leaves chords, fields and IME input alone", () => {
    expect(press("a", { modified: true })).toBeNull();
    expect(press("a", { inField: true })).toBeNull();
    expect(press("a", { composing: true })).toBeNull();
    expect(press("q")).toBeNull();
  });

  test("a held key walks the list but never answers twice", () => {
    expect(press("j", { repeat: true })).toEqual({ kind: "move", step: 1 });
    expect(press("a", { repeat: true })).toBeNull();
  });
});

describe("verdictActions", () => {
  test("every kind of item has an answer besides Snooze", () => {
    const items = [
      approvalItem("bun install"),
      questionItem(),
      failedItem(),
      issueItem(),
      only(inboxOf({ reviews: [makeReview(1)] })),
      only(inboxOf({ threads: [askingThread(makeAsk("unread", "ls"))] })),
    ];

    for (const item of items) {
      const verdicts = verdictActions(item).map((action) => action.verdict);
      expect(verdicts).toContain("snooze");
      expect(verdicts.length).toBeGreaterThan(1);
    }
  });

  test("a high-risk command asks for a second press, a plain one does not", () => {
    expect(findVerdict(approvalItem("rm -rf dist"), "approve")?.confirm).toBe("Allow anyway");
    expect(findVerdict(approvalItem("bun install"), "approve")?.confirm).toBeNull();
  });

  test("names a broad grant for what it is, and confirms it", () => {
    const item = approvalItem("bun install", {
      options: [{ id: "always", label: "Always allow" }],
    });

    expect(findVerdict(item, "approve")).toMatchObject({
      label: "Always allow",
      confirm: "Allow anyway",
    });
    expect(findVerdict(item, "reject")).toBeUndefined();
  });

  test("A answers a question only when the agent recommended one", () => {
    const options = [
      { id: "sqlite", label: "SQLite (Recommended)" },
      { id: "postgres", label: "Postgres" },
    ];

    expect(findVerdict(questionItem(), "approve")).toBeUndefined();
    expect(findVerdict(questionItem({ options }), "approve")?.label).toBe("SQLite");
  });
});

const makeDeps = () => {
  const calls: Array<readonly [string, ...ReadonlyArray<unknown>]> = [];
  const record =
    (name: string) =>
    (...args: ReadonlyArray<unknown>) => {
      calls.push([name, ...args]);
      return Promise.resolve(undefined);
    };
  const thread = makeThread("f");
  const deps = {
    actions: {
      respondApproval: mock(record("respond")),
      sendTurn: mock(record("send")),
      settleThread: mock(record("settle")),
      updateIssue: mock(record("updateIssue")),
      createIssueComment: mock(record("comment")),
      loadThreadDetail: () =>
        Promise.resolve(
          makeDetail(thread.id, [makeTurn(thread.id, "t", { userMessage: "Port it" })]),
        ),
    },
    platformApi: () => Promise.reject(new Error("No pull request here.")),
    reviews: { rerun: mock(record("rerun")) },
    sources: NO_INBOX_SOURCES,
  };
  return { calls, deps: deps as unknown as VerdictDeps };
};

describe("runVerdict", () => {
  test("allows and denies with the provider's own options", async () => {
    const { calls, deps } = makeDeps();
    const item = approvalItem("bun install");

    expect(await runVerdict(item, { kind: "approve" }, deps)).toBe("settled");
    expect(await runVerdict(item, { kind: "reject" }, deps)).toBe("settled");
    expect(calls).toEqual([
      ["respond", "thread-a", "a", { optionId: "accept" }],
      ["respond", "thread-a", "a", { optionId: "decline" }],
    ]);
  });

  test("steering a request refuses it, then says what to do instead", async () => {
    const { calls, deps } = makeDeps();
    await runVerdict(approvalItem("bun install"), { kind: "steer", text: " Use npm " }, deps);

    expect(calls).toEqual([
      ["respond", "thread-a", "a", { optionId: "decline" }],
      ["send", "thread-a", { prompt: "Use npm", mode: "steer" }],
    ]);
  });

  test("retries a failed worker with the message that failed", async () => {
    const { calls, deps } = makeDeps();
    await runVerdict(failedItem(), { kind: "retry" }, deps);

    expect(calls).toEqual([["send", "f", { prompt: "Port it" }]]);
  });

  test("replies to an issue once, then moves it on quietly", async () => {
    const { calls, deps } = makeDeps();
    await runVerdict(issueItem(), { kind: "steer", text: "30 days" }, deps);

    expect(calls).toEqual([
      ["comment", "agent-1", "issue-1", { body: "30 days" }],
      ["updateIssue", "agent-1", "issue-1", { state: "in_progress", notifyAgent: false }],
    ]);
  });

  test("continues, stops and steers a paused run through its own request", async () => {
    const pause = makePause("capped");
    const { calls, deps } = makeDeps();
    const resume = mock((_pause: BudgetPause) => Promise.resolve());
    const sources = { ...NO_INBOX_SOURCES, budget: { pauses: [pause], resume } };
    const item = only(inboxOf({ threads: [askingThread(pause.approval)], sources }));

    expect(findVerdict(item, "approve")?.label).toBe("Continue");
    await runVerdict(item, { kind: "approve" }, { ...deps, sources });
    expect(resume).toHaveBeenCalledWith(pause);

    await runVerdict(item, { kind: "reject" }, deps);
    await runVerdict(item, { kind: "steer", text: "Only the parser" }, deps);
    expect(calls).toEqual([
      ["respond", "thread-capped", "capped", { dismissed: true }],
      ["respond", "thread-capped", "capped", { answers: { continue: "Only the parser" } }],
    ]);
  });

  test("Continue picks the server's own option", () => {
    expect(resumeInput(makePause("capped").approval)).toMatchObject({
      answers: { continue: "Continue" },
    });
  });
});
