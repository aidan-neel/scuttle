import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { ThreadTurn } from "@scuttle/contracts";
import { ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import * as motion from "motion/react";
import { act } from "react";
import type { Root } from "react-dom/client";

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

const render = (anchored: boolean, turn: ThreadTurn = TURN) =>
  act(async () =>
    root?.render(
      <turnView.ThreadTurnView
        turn={turn}
        anchored={anchored}
        returnFocusId="composer"
        onRespondApproval={async () => undefined}
      />,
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

describe("thread message delivery", () => {
  test("delivers whole messages between typing bubbles", async () => {
    root = client.createRoot(document.body.appendChild(document.createElement("div")));
    const update = (assistantMessage: string, status: ThreadTurn["status"] = "running") =>
      render(true, { ...TURN, assistantMessage, status });
    const messages = () =>
      Array.from(document.querySelectorAll("[data-assistant-messages] p"), (p) => p.textContent);

    await update("First");
    expect(messages()).toEqual([]);
    expect(document.querySelector("[data-typing-bubble]")).not.toBeNull();
    await update("First message.\n\nSec");
    expect(messages()).toEqual(["First message."]);
    await update("First message.\n\nSecond");
    expect(messages()).toEqual(["First message."]);
    expect(document.querySelector("[data-typing-bubble]")).not.toBeNull();
    await update("First message.\n\nSecond message.", "completed");
    expect(messages()).toEqual(["First message.", "Second message."]);
    expect(document.querySelector("[data-typing-bubble]")).toBeNull();
  });
});
