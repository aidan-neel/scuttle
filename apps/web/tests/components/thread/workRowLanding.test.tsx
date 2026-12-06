import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { ThreadTurn } from "@scuttle/contracts";
import { ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { MotionGlobalConfig, processFrame } from "motion/react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { ThreadTurnView } from "../../../src/components/thread/ThreadTurnView.tsx";
import { FollowTravelContext } from "../../../src/lib/useMeasuredHeight.ts";

type ClientModule = typeof import("react-dom/client");

const AT = "2026-12-06T00:00:00.000Z";

const runningTurn: ThreadTurn = {
  id: TurnId.make("turn-1"),
  threadId: ThreadId.make("thread-1"),
  userMessage: "Break the build",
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
  startedAt: AT,
};

let client: ClientModule;
let root: Root | null = null;
let travelPx = 0;
let nowMs = 0;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
});

beforeEach(() => {
  MotionGlobalConfig.useManualTiming = true;
  nowMs = performance.now();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  MotionGlobalConfig.useManualTiming = false;
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const mountTurn = async (entering: boolean) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () =>
    root?.render(
      <FollowTravelContext value={() => travelPx}>
        <ThreadTurnView
          turn={runningTurn}
          entering={entering}
          opening={entering}
          returnFocusId="composer"
          onRespondApproval={async () => undefined}
        />
      </FollowTravelContext>,
    ),
  );

  return () => Number(container.querySelector("[data-work-row]")?.parentElement?.style.opacity);
};

const frames = async (count: number) => {
  for (let frame = 0; frame < count; frame += 1) {
    await act(async () => {
      nowMs += 1000 / 60;
      processFrame(nowMs);
    });
  }
};

describe("a landing turn's work row", () => {
  test("stays hidden while the view travels to it, then fades in once it lands", async () => {
    travelPx = 240;
    const opacity = await mountTurn(true);
    await frames(12);

    expect(opacity()).toBe(0);

    travelPx = 0;
    await frames(60);

    expect(opacity()).toBe(1);
  });

  test("shows at once in a turn that was already there", async () => {
    travelPx = 240;
    const opacity = await mountTurn(false);

    expect(opacity()).toBe(1);
  });
});
