import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { ThreadTurn } from "@scuttle/contracts";
import { ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { act } from "react";
import type { Root } from "react-dom/client";

type ClientModule = typeof import("react-dom/client");
type MotionModule = typeof import("motion/react");
type TurnModule = typeof import("../../../src/components/thread/ThreadTurnView.tsx");

const turn: ThreadTurn = {
  id: TurnId.make("turn-1"),
  threadId: ThreadId.make("thread-1"),
  userMessage: "Plan the release",
  assistantMessage: "",
  thinkingText: "",
  modelSelection: {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-opus-5-5",
  },
  activities: [],
  approvals: [],
  status: "running",
  startedAt: "2026-12-06T00:00:00.000Z",
};

let client: ClientModule;
let motion: MotionModule;
let turnModule: TurnModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  turnModule = await import("../../../src/components/thread/ThreadTurnView.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  motion.hasReducedMotionListener.current = false;
  motion.prefersReducedMotion.current = null;
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

/** The landing turn's transform on the first frame it paints. */
const firstPaint = async (reduced: boolean) => {
  // Motion reads the media query once per process, so each case sets the answer itself.
  motion.hasReducedMotionListener.current = true;
  motion.prefersReducedMotion.current = reduced;
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  const { ThreadTurnView } = turnModule;
  await act(async () =>
    root?.render(
      <ThreadTurnView
        turn={turn}
        entering
        opening
        returnFocusId="composer"
        onRespondApproval={async () => undefined}
      />,
    ),
  );

  return host.querySelector<HTMLElement>("article")?.style.transform ?? "";
};

describe("ThreadTurnView landing", () => {
  test("a landing turn rises from 8px below as it fades in", async () => {
    expect(await firstPaint(false)).toContain("translateY(8px)");
  });

  test("under reduced motion a landing turn first paints where it rests", async () => {
    expect(await firstPaint(true)).not.toContain("translateY");
  });
});
