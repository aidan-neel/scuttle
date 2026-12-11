import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, jest, test } from "bun:test";
import type { ActivityItem, ThreadTurn } from "@scuttle/contracts";
import { ActivityId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { act } from "react";
import type { Root } from "react-dom/client";
import {
  decideWorkReveal,
  revealDelayLeft,
  WORK_REVEAL_DELAY_MS,
} from "../../../src/components/thread/workReveal.ts";

type ClientModule = typeof import("react-dom/client");
type WorkModule = typeof import("../../../src/components/thread/WorkProgress.tsx");

let client: ClientModule;
let motion: typeof import("motion/react");
let work: WorkModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  work = await import("../../../src/components/thread/WorkProgress.tsx");
});

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  jest.useRealTimers();
});

afterAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = false;
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const makeTurn = (overrides: Partial<ThreadTurn> = {}): ThreadTurn => ({
  id: TurnId.make("turn-1"),
  threadId: ThreadId.make("thread-1"),
  userMessage: "hi",
  assistantMessage: "",
  thinkingText: "",
  status: "running",
  startedAt: ago(0),
  modelSelection: {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-sonnet-4-6",
  },
  activities: [],
  approvals: [],
  ...overrides,
});

const runningStep: ActivityItem = {
  id: ActivityId.make("act-1"),
  turnId: TurnId.make("turn-1"),
  threadId: ThreadId.make("thread-1"),
  kind: "command",
  label: "Checked disk, main CI and open PRs",
  activeLabel: "Checking disk, main CI and open PRs",
  status: "running",
  startedAt: ago(0),
};

const render = async (turn: ThreadTurn) => {
  if (root === null) {
    const host = document.createElement("div");
    document.body.append(host);
    root = client.createRoot(host);
  }
  const next = root;
  await act(async () => next.render(<work.WorkProgress turn={turn} />));
};

const advance = (ms: number) => act(async () => jest.advanceTimersByTime(ms));

const reveal = () => document.querySelector("[data-work-row]")?.getAttribute("data-work-reveal");

describe("decideWorkReveal", () => {
  const base = { fresh: true, due: false, running: true, replied: false, stepRunning: false };

  test("shows a turn that was already older than the delay at once", () => {
    expect(decideWorkReveal({ ...base, fresh: false })).toBe("instant");
  });

  test("hides a fresh turn until the delay passes, then fades it in", () => {
    expect(decideWorkReveal(base)).toBe("hidden");
    expect(decideWorkReveal({ ...base, due: true })).toBe("fade");
  });

  test("keeps hiding a fresh turn whose reply started before the delay passed", () => {
    expect(decideWorkReveal({ ...base, due: true, replied: true })).toBe("hidden");
  });

  test("brings the row in when a step runs after the reply paused", () => {
    expect(decideWorkReveal({ ...base, due: true, replied: true, stepRunning: true })).toBe("fade");
  });
});

describe("revealDelayLeft", () => {
  test("counts down from the delay and never goes below zero or above it", () => {
    const start = "2026-12-10T00:00:00.000Z";
    const at = (ms: number) => Date.parse(start) + ms;

    expect(revealDelayLeft(start, at(0))).toBe(WORK_REVEAL_DELAY_MS);
    expect(revealDelayLeft(start, at(200))).toBe(300);
    expect(revealDelayLeft(start, at(900))).toBe(0);
    expect(revealDelayLeft(start, at(-5_000))).toBe(WORK_REVEAL_DELAY_MS);
  });
});

describe("WorkProgress reveal delay", () => {
  test("stays hidden before 500ms and fades in with opacity once it passes", async () => {
    await render(makeTurn());

    expect(reveal()).toBe("hidden");
    expect(document.querySelector("[data-work-row]")?.getAttribute("aria-hidden")).toBe("true");

    await advance(WORK_REVEAL_DELAY_MS - 1);
    expect(reveal()).toBe("hidden");

    await advance(1);
    const row = document.querySelector("[data-work-row]");
    expect(reveal()).toBe("fade");
    expect(row?.className).toContain("transition-opacity");
    expect(row?.className).not.toMatch(/translate|scale|blur/);
    expect(row?.hasAttribute("aria-hidden")).toBe(false);
  });

  test("never shows when the reply's first words arrive within 500ms", async () => {
    const turn = makeTurn();
    await render(turn);
    await advance(200);
    await render({ ...turn, assistantMessage: "Done already." });
    await advance(2_000);

    expect(reveal()).toBe("hidden");
  });

  test("shows at once for a turn that was already running before it mounted", async () => {
    await render(makeTurn({ startedAt: ago(12_000) }));

    expect(reveal()).toBe("instant");
  });

  test("shows the current step as the live activity line once revealed", async () => {
    await render(makeTurn({ activities: [runningStep] }));
    await advance(WORK_REVEAL_DELAY_MS);

    const line = document.querySelector("[data-work-activity]");
    expect(line?.textContent).toBe("Checking disk, main CI and open PRs");
  });

  test("drops the activity line once the turn ends", async () => {
    const turn = makeTurn({ startedAt: ago(5_000), activities: [runningStep] });
    await render(turn);
    expect(document.querySelector("[data-work-activity]")).not.toBeNull();

    await render({
      ...turn,
      status: "completed",
      activities: [{ ...runningStep, status: "completed" }],
    });
    expect(document.querySelector("[data-work-activity]")).toBeNull();
  });
});
