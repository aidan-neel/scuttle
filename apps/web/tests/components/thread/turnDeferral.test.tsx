import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, jest, spyOn, test } from "bun:test";
import type { ThreadTurn } from "@scuttle/contracts";
import { deriveBotAvatar } from "@scuttle/shared/botAvatar";
import { ActivityId, ApprovalId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import * as motion from "motion/react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { LeadIdentityContext } from "../../../src/components/agents/leadIdentity.ts";

type ClientModule = typeof import("react-dom/client");
type TurnViewModule = typeof import("../../../src/components/thread/ThreadTurnView.tsx");

let client: ClientModule;
let turnView: TurnViewModule;
let root: Root | null = null;

beforeAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = true;
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  turnView = await import("../../../src/components/thread/ThreadTurnView.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  jest.useRealTimers();
  document.body.innerHTML = "";
});

afterAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = false;
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const TURN: ThreadTurn = {
  id: TurnId.make("turn-1"),
  threadId: ThreadId.make("thread-1"),
  userMessage: "Write the release notes",
  assistantMessage: "Here are the notes.",
  thinkingText: "",
  modelSelection: {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-opus-5-5",
  },
  activities: [],
  approvals: [],
  status: "completed",
  startedAt: "2026-12-04T00:00:00.000Z",
};

const BOT = { name: "Scout", avatar: deriveBotAvatar("scout"), face: null };

const render = (anchored: boolean, turn: ThreadTurn = TURN) =>
  act(async () =>
    root?.render(
      <LeadIdentityContext value={BOT}>
        <turnView.ThreadTurnView
          turn={turn}
          anchored={anchored}
          returnFocusId="composer"
          onRespondApproval={async () => undefined}
        />
      </LeadIdentityContext>,
    ),
  );

const deferred = () =>
  document.querySelector("article")?.className.includes("content-visibility") ?? false;

describe("ThreadTurnView deferral", () => {
  test("defers a turn that has never laid out in full", async () => {
    root = client.createRoot(document.body.appendChild(document.createElement("div")));
    await render(false);

    expect(deferred()).toBe(true);
  });

  test("keeps a turn in full once it stops being anchored, so it never shrinks to the placeholder", async () => {
    root = client.createRoot(document.body.appendChild(document.createElement("div")));
    await render(true);
    expect(deferred()).toBe(false);

    await render(false);

    expect(deferred()).toBe(false);
  });
});

describe("ThreadTurnView live mark", () => {
  test("marks the turn live while it runs, after its reply starts, and drops the mark once it settles", async () => {
    root = client.createRoot(document.body.appendChild(document.createElement("div")));
    const live = () => document.querySelector("article")?.hasAttribute("data-turn-live");

    await render(true, { ...TURN, status: "running" });
    expect(live()).toBe(true);

    await render(true);
    expect(live()).toBe(false);
  });
});

const advance = (ms: number) => act(async () => jest.advanceTimersByTime(ms));

const update = (assistantMessage: string, status: ThreadTurn["status"] = "running") =>
  render(true, { ...TURN, assistantMessage, status });

const checkReply = (paragraphs: string[], typing: boolean) => {
  expect(
    Array.from(document.querySelectorAll("[data-assistant-messages] p"), (p) => p.textContent),
  ).toEqual(paragraphs);
  expect(document.querySelector("[data-typing-bubble]") !== null).toBe(typing);
};

describe("paced agent replies", () => {
  const text = "One\n\nTwo\n\nThree";
  const mount = async (status: ThreadTurn["status"] = "running") => {
    jest.useFakeTimers();
    root = client.createRoot(document.body.appendChild(document.createElement("div")));
    await update(status === "running" ? "" : text, status);
  };

  test("stays quiet while thinking or between tools after delivering a paragraph", async () => {
    await mount();
    checkReply([], false);
    const activity = {
      threadId: TURN.threadId,
      turnId: TURN.id,
      id: ActivityId.make("work"),
      label: "Work",
      activeLabel: "Working",
      startedAt: TURN.startedAt,
    };
    for (const step of [
      { kind: "command", status: "completed" },
      { kind: "thinking", status: "running" },
    ] as const) {
      await render(true, {
        ...TURN,
        status: "running",
        assistantMessage: "First.\n\n ",
        activities: [{ ...activity, ...step }],
      });
      checkReply(["First."], false);
    }
    await update("First.\n\nNext");
    checkReply(["First."], true);
  });

  test("hides typing during thinking and tool-only stretches after text and resumes it when text streams", async () => {
    await mount();
    const base = {
      threadId: TURN.threadId,
      turnId: TURN.id,
      startedAt: TURN.startedAt,
    };
    const thinking = {
      ...base,
      id: ActivityId.make("thought"),
      kind: "thinking",
      label: "Thought",
      activeLabel: "Thinking",
    } as const;
    const tool = (id: string) => ({
      ...base,
      id: ActivityId.make(id),
      kind: "command" as const,
      label: "Check",
      activeLabel: "Checking",
    });

    await render(true, {
      ...TURN,
      status: "running",
      assistantMessage: "",
      activities: [{ ...tool("first"), status: "running" }],
    });
    checkReply([], false);

    await render(true, {
      ...TURN,
      status: "running",
      assistantMessage: "Checking",
      activities: [{ ...tool("first"), status: "completed" }],
    });
    checkReply([], true);

    await render(true, {
      ...TURN,
      status: "running",
      assistantMessage: "Checking",
      activities: [
        { ...tool("first"), status: "completed" },
        { ...thinking, status: "running" },
      ],
    });
    checkReply(["Checking"], false);

    await render(true, {
      ...TURN,
      status: "running",
      assistantMessage: "Checking\n\nMore",
      activities: [
        { ...tool("first"), status: "completed" },
        { ...thinking, status: "completed" },
      ],
    });
    checkReply(["Checking"], true);

    await render(true, {
      ...TURN,
      status: "running",
      assistantMessage: "Checking\n\nMore",
      activities: [
        { ...tool("first"), status: "completed" },
        { ...thinking, status: "completed" },
        { ...tool("second"), status: "running" },
      ],
    });
    checkReply(["Checking", "More"], false);

    await render(true, {
      ...TURN,
      status: "running",
      assistantMessage: "Checking\n\nMore detail",
      activities: [
        { ...tool("first"), status: "completed" },
        { ...thinking, status: "completed" },
        { ...tool("second"), status: "completed" },
      ],
    });
    checkReply(["Checking", "More"], true);

    await update("Checking\n\nMore detail.", "completed");
    checkReply(["Checking", "More detail."], false);
  });

  test("holds back an unfinished paragraph until completion and the gap have both passed", async () => {
    await mount();
    await update("First");
    checkReply([], true);
    await update("First message.\n\nSec");
    checkReply(["First message."], true);
    await update("First message.\n\nSecond");
    checkReply(["First message."], true);
    await update("First message.\n\nSecond message.", "completed");
    checkReply(["First message."], true);
    await advance(350);
    checkReply(["First message.", "Second message."], false);
  });

  test("caps the pause after a long bubble and adds no delay to a slow stream", async () => {
    await mount();
    const long = "x".repeat(500);
    await update(long + "\n\nTwo\n\n");
    await advance(899);
    checkReply([long], true);
    await advance(1);
    checkReply([long, "Two"], false);
    await advance(1000);
    await update(long + "\n\nTwo\n\nThree", "completed");
    checkReply([long, "Two", "Three"], false);
  });

  test("opens completed history in full", async () => {
    await mount("completed");
    checkReply(["One", "Two", "Three"], false);
  });

  test("paces a single chunk while the last paragraph is still open", async () => {
    await mount();
    await update(text + "\n\n");
    checkReply(["One"], true);
    await advance(349);
    await update(text + "\n\nTail");
    checkReply(["One"], true);
    await advance(1);
    checkReply(["One", "Two"], true);
    await advance(350);
    checkReply(["One", "Two", "Three"], true);
  });

  test("finishes a buffered reply without restarting the gap", async () => {
    await mount();
    await update(text);
    checkReply(["One"], true);
    await advance(200);
    await update(text, "completed");
    checkReply(["One"], true);
    await advance(150);
    checkReply(["One", "Two"], true);
    await advance(350);
    checkReply(["One", "Two", "Three"], false);
  });

  test("reduced motion skips all gaps", async () => {
    await mount();
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    Object.defineProperty(media, "matches", { value: true });
    const query = spyOn(window, "matchMedia").mockReturnValue(media);
    try {
      await update(text);
      checkReply(["One", "Two"], true);
      await update(text, "completed");
      checkReply(["One", "Two", "Three"], false);
    } finally {
      query.mockRestore();
    }
  });

  for (const status of ["failed", "interrupted"] as const) {
    test(`${status} flushes the queue and trims an unfinished destination`, async () => {
      await mount();
      await update(text);
      await update(text + " [link](https://example", status);
      checkReply(["One", "Two", "Three "], false);
      await advance(1000);
      checkReply(["One", "Two", "Three "], false);
    });
  }

  test("tool and approval boundaries confirm an open paragraph", async () => {
    await mount();
    const ids = { threadId: TURN.threadId, turnId: TURN.id };
    await update(text);
    await render(true, {
      ...TURN,
      status: "running",
      assistantMessage: text,
      activities: [
        {
          ...ids,
          id: ActivityId.make("step"),
          kind: "command",
          label: "Check",
          activeLabel: "Checking",
          status: "running",
          startedAt: TURN.startedAt,
        },
      ],
    });
    checkReply(["One", "Two", "Three"], false);
    await update(text);
    checkReply(["One", "Two", "Three"], false);
    await update(text + "\n\nFour");
    checkReply(["One", "Two", "Three"], true);
    await render(true, {
      ...TURN,
      status: "running",
      assistantMessage: text + "\n\nFour",
      approvals: [
        {
          ...ids,
          id: ApprovalId.make("approval"),
          kind: "permission",
          title: "Allow?",
          options: [],
          status: "pending",
          createdAt: TURN.startedAt,
        },
      ],
    });
    checkReply(["One", "Two", "Three", "Four"], false);
  });

  test("keeps lists, code, links and trailing images intact", async () => {
    await mount();
    await update(
      "Details\n\n- A\n\n- B\n\n```ts\na\n\nb\n```\n\n[End](https://example.com)\n\n![plot](https://example.com/a.png)",
      "completed",
    );
    expect(document.querySelectorAll("li")).toHaveLength(2);
    expect(document.querySelector("pre")).toBeNull();
    await advance(350);
    expect(document.querySelector("pre")?.textContent).toContain("a\n\nb");
    await advance(350);
    expect(document.querySelector("a")?.textContent).toContain("End");
    expect(document.querySelector("img")).not.toBeNull();
    expect(document.querySelector("[data-typing-bubble]")).toBeNull();
  });
});
