import { describe, expect, test } from "bun:test";
import { ThreadId } from "@scuttle/shared/ids";
import { budgetPauses, policyRisk } from "../../../src/components/inbox/approvalFacts.ts";
import { inboxContext, inboxTitle, splitInbox } from "../../../src/components/inbox/inboxModel.ts";
import { isHidden } from "../../../src/components/inbox/hiddenItems.ts";
import { NO_INBOX_SOURCES } from "../../../src/components/inbox/inboxSources.ts";
import { makeEntry } from "../../support/pullRequestFixtures.ts";
import { linkOf, makeDelegation, makeThread } from "../../support/workspaceFixtures.ts";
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
  minutesAgo,
  NOW_MS,
} from "./inboxFixtures.ts";

const READY = {
  kind: "known",
  checks: { passed: 4, failed: 0, pending: 0 },
  mergeable: "mergeable",
  review: "approved",
  additions: 5,
  deletions: 1,
  changedFiles: 2,
} as const;

const idsIn = (facts: Parameters<typeof inboxOf>[0], lane: "priority" | "other" = "priority") =>
  splitInbox(inboxOf(facts))[lane].map((entry) => entry.id);

describe("inboxTitle", () => {
  const titleOf = (title: string) => {
    const ask = makeAsk("a", "bun test", { title });
    return inboxOf({ threads: [askingThread(ask)], asks: asksOf(ask) }).map(inboxTitle);
  };

  test("does not repeat the command a request is titled with", () => {
    expect(titleOf("bun test")).toEqual(["Run command"]);
    expect(titleOf("Install packages")).toEqual(["Install packages"]);
  });
});

describe("inbox order", () => {
  test("ranks the four classes by what a delay costs", () => {
    const approval = makeAsk("a", "bun install", { createdAt: minutesAgo(1) });
    const question = makeQuestion("q", { createdAt: minutesAgo(50) });
    const entry = makeEntry(7, { status: READY, headBranch: "scuttle/x" });
    const origin = makeThread("origin", {
      projectId: entry.projectId,
      branch: "scuttle/x",
      runtime: "worktree",
    });

    expect(
      idsIn({
        threads: [
          failedThread("broken", "Exited", minutesAgo(90)),
          origin,
          askingThread(question),
          askingThread(approval),
        ],
        pulls: [entry],
        asks: asksOf(approval, question),
      }),
    ).toEqual(["ask:a", "ask:q", "pull:p1:7", "failed:broken"]);
  });

  test("puts what holds up a crew first, then the longest wait", () => {
    const lead = makeAsk("lead", "make a", { createdAt: minutesAgo(1) });
    const older = makeAsk("older", "make b", { createdAt: minutesAgo(30) });
    const newer = makeAsk("newer", "make c", { createdAt: minutesAgo(3) });
    const link = linkOf(
      makeDelegation("d", { parentThreadId: lead.threadId, childThreadId: ThreadId.make("w") }),
    );

    expect(
      idsIn({
        threads: [newer, older, lead].map((ask) => askingThread(ask)),
        links: [link],
        asks: asksOf(lead, older, newer),
      }),
    ).toEqual(["ask:lead", "ask:older", "ask:newer"]);
  });
});

describe("what a row names", () => {
  test("a worker goes by its task, and a lone approval says which work it belongs to", () => {
    const ask = makeAsk("1", "bun install");
    const link = linkOf(makeDelegation("d1", { childThreadId: ask.threadId, title: "Ferry feed" }));
    const { priority } = splitInbox(
      inboxOf({ threads: [askingThread(ask)], links: [link], asks: asksOf(ask) }),
    );

    expect(priority.map(inboxContext)).toEqual(["Ferry feed"]);
  });
});

describe("identical asks", () => {
  test("share one row that answers for every agent", () => {
    const asks = ["1", "2", "3"].map((id) => makeAsk(id, "bun  install"));
    const other = makeAsk("4", "bun run build");
    const { priority } = splitInbox(
      inboxOf({
        threads: [...asks, other].map((ask) => askingThread(ask)),
        asks: asksOf(...asks, other),
      }),
    );

    expect(priority.map((entry) => entry.members.length)).toEqual([3, 1]);
    expect(priority.map(inboxContext)).toEqual(["3 agents", askingThread(other).title]);
  });

  test("stay apart when the choices differ or the command is unknown", () => {
    const narrow = makeAsk("1", "bun install");
    const broad = makeAsk("2", "bun install", { options: [{ id: "always", label: "Always" }] });
    const blank = ["3", "4"].map((id) => makeAsk(id, ""));

    expect(
      idsIn({
        threads: [narrow, broad, ...blank].map((ask) => askingThread(ask)),
        asks: asksOf(narrow, broad, ...blank),
      }),
    ).toHaveLength(4);
  });

  test("never merge two questions", () => {
    const asks = ["1", "2"].map((id) => makeQuestion(id));

    expect(
      idsIn({ threads: asks.map((ask) => askingThread(ask)), asks: asksOf(...asks) }),
    ).toHaveLength(2);
  });
});

describe("Priority and Other", () => {
  test("Other takes findings, foreign pull requests and day-old failures", () => {
    const facts = {
      threads: [failedThread("old", "Exited", minutesAgo(60 * 30))],
      pulls: [makeEntry(9, { status: READY })],
      reviews: [makeReview(2), makeReview(0)],
    };

    expect(idsIn(facts)).toEqual([]);
    expect(idsIn(facts, "other").toSorted()).toEqual([
      "failed:old",
      "pull:p1:9",
      "review:review-1",
    ]);
  });

  test("an issue that needs the reader is a priority, and one in progress is not here", () => {
    expect(idsIn({ issues: [makeInboxIssue()] })).toEqual(["issue:issue-1"]);
    expect(idsIn({ issues: [makeInboxIssue({ state: "in_progress" })] })).toEqual([]);
  });

  test("settled, archived and snoozed threads ask for nothing", () => {
    const threads = [
      { settledAt: minutesAgo(1) },
      { archivedAt: minutesAgo(1) },
      { snoozedUntil: new Date(NOW_MS + 60_000).toISOString() },
    ].map((overrides, index) => ({ ...failedThread(`t${index}`, "Exited"), ...overrides }));

    expect(inboxOf({ threads })).toEqual([]);
  });
});

describe("budget pauses", () => {
  const paused = makePause("capped");
  const facts = {
    threads: [askingThread(paused.approval)],
    asks: asksOf(paused.approval),
  };
  const sources = {
    ...NO_INBOX_SOURCES,
    budget: { pauses: budgetPauses(facts.asks), resume: () => Promise.resolve() },
  };

  test("take the place of the question that carries them", () => {
    expect(inboxOf({ ...facts, sources }).map((item) => item.kind)).toEqual(["budget"]);
  });

  test("keep the id the sidebar count sees, so hiding one hides both", () => {
    const [seen] = inboxOf({ threads: facts.threads });
    const [item] = inboxOf({ ...facts, sources });

    expect([item?.id, item?.stamp]).toEqual([seen?.id, seen?.stamp]);
  });

  test("are gone once the thread waits on something else", () => {
    const next = makeAsk("next", "bun install", { threadId: paused.approval.threadId });
    const items = inboxOf({
      threads: [askingThread(next)],
      asks: asksOf(paused.approval, next),
      sources,
    });

    expect(items.map((item) => item.kind)).toEqual(["approval"]);
  });
});

describe("risk from the server's policy", () => {
  const ask = (layer: "floor" | "builtin", ruleId: string) =>
    makeAsk("a", "ls", { policy: { verdict: "ask", layer, ruleId, reason: "" } });

  test("a floor rule or a known risk is high, and the rest is left to the command", () => {
    expect(policyRisk(ask("floor", "floor.merge"))).toBe("high");
    expect(policyRisk(ask("builtin", "builtin.risk"))).toBe("high");
    expect(policyRisk(ask("builtin", "builtin.unknown-command"))).toBeUndefined();
    expect(policyRisk(makeAsk("b", "ls"))).toBeUndefined();
  });
});

describe("hidden items", () => {
  const item = { id: "failed:a", stamp: "1" };

  test("a snooze ends on time", () => {
    const hidden = new Map([[item.id, { ...item, until: NOW_MS }]]);

    expect(isHidden(item, hidden, NOW_MS - 1)).toBe(true);
    expect(isHidden(item, hidden, NOW_MS)).toBe(false);
  });

  test("a dismissed item comes back once it asks something new", () => {
    const hidden = new Map([[item.id, { ...item, until: null }]]);

    expect(isHidden(item, hidden, NOW_MS)).toBe(true);
    expect(isHidden({ ...item, stamp: "2" }, hidden, NOW_MS)).toBe(false);
  });
});
