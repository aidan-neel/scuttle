import { GlobalRegistrator } from "@happy-dom/global-registrator";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";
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
  userMessage: "Write two short paragraphs about sand dunes",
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

const failedTurn: ThreadTurn = {
  ...runningTurn,
  userMessage: "Break the build",
  status: "failed",
  error: "The provider stopped",
};

const repliedTurn: ThreadTurn = {
  ...runningTurn,
  assistantMessage: "Dunes move as wind carries sand up one face and drops it down the other.",
};

const VIEW_BOTTOM_PX = 600;
const ROW_TOP_PX = 300;
const REPLY_TOP_PX = 360;

let client: ClientModule;
let root: Root | null = null;
let container: HTMLElement | null = null;
let travelPx = 0;
let revealBottomPx = 0;
let replyHeightPx = 48;
let nowMs = 0;
let nativeRect: HTMLElement["getBoundingClientRect"];

const rectOf = (element: Element) => {
  if (element.hasAttribute("data-reveal")) return new DOMRect(0, 0, 600, revealBottomPx);
  if (element.hasAttribute("data-view")) return new DOMRect(0, 0, 600, VIEW_BOTTOM_PX);
  if (element.querySelector(":scope > [data-work-row]") !== null) {
    return new DOMRect(0, ROW_TOP_PX, 600, 28);
  }
  if (element.matches("[data-transcript-row]")) {
    return new DOMRect(0, REPLY_TOP_PX, 600, replyHeightPx);
  }

  return new DOMRect(0, 0, 600, 10_000);
};

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  nativeRect = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function rect(this: HTMLElement) {
    return rectOf(this);
  };
  client = await import("react-dom/client");
});

beforeEach(() => {
  MotionGlobalConfig.useManualTiming = true;
  nowMs = performance.now();
  travelPx = 0;
  revealBottomPx = 0;
  replyHeightPx = 48;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container = null;
  MotionGlobalConfig.useManualTiming = false;
  document.body.innerHTML = "";
});

afterAll(async () => {
  HTMLElement.prototype.getBoundingClientRect = nativeRect;
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const renderTurn = async (turn: ThreadTurn, entering: boolean) => {
  await act(async () =>
    root?.render(
      <div data-view="" style={{ overflowY: "auto" }}>
        <div data-reveal="" style={{ overflowY: "clip" }}>
          <FollowTravelContext value={() => travelPx}>
            <ThreadTurnView
              turn={turn}
              entering={entering}
              opening={entering}
              assistantAvatar={<span data-face="" />}
              returnFocusId="composer"
              onRespondApproval={async () => undefined}
            />
          </FollowTravelContext>
        </div>
      </div>,
    ),
  );
};

const mountTurn = async (turn: ThreadTurn, entering: boolean) => {
  container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await renderTurn(turn, entering);
};

const opacityOf = (selector: string) => {
  const element = container?.querySelector<HTMLElement>(selector) ?? null;
  return element === null ? Number.NaN : Number(element.style.opacity);
};

const rowOpacity = () => {
  const row = container?.querySelector("[data-work-row]")?.parentElement ?? null;
  return row instanceof HTMLElement ? Number(row.style.opacity) : Number.NaN;
};

const replyOpacity = () => {
  const reply = container?.querySelector("[data-transcript-row]")?.parentElement ?? null;
  return reply instanceof HTMLElement ? Number(reply.style.opacity) : Number.NaN;
};

const frames = async (count: number, each: () => void = () => {}) => {
  for (let frame = 0; frame < count; frame += 1) {
    await act(async () => {
      nowMs += 1000 / 60;
      processFrame(nowMs);
    });
    each();
  }
};

describe("a landing turn's work row", () => {
  test("stays hidden in a plain prompt landing with no follow travel until the reveal reaches it", async () => {
    revealBottomPx = ROW_TOP_PX - 40;
    await mountTurn(runningTurn, true);
    await frames(20);

    expect(rowOpacity()).toBe(0);

    revealBottomPx = ROW_TOP_PX + 2;
    await frames(4);

    expect(rowOpacity()).toBe(0);

    revealBottomPx = ROW_TOP_PX + 14;
    const seen: Array<number> = [];
    await frames(40, () => seen.push(rowOpacity()));

    expect(seen[0]).toBeLessThan(0.5);
    expect(seen.at(-1)).toBe(1);
  });

  test("stays hidden in a failed turn's landing while the reveal is held short for the follow", async () => {
    travelPx = 240;
    revealBottomPx = ROW_TOP_PX - 240;
    await mountTurn(failedTurn, true);
    await frames(20);

    expect(rowOpacity()).toBe(0);

    travelPx = 0;
    revealBottomPx = ROW_TOP_PX + 28;
    const seen: Array<number> = [];
    await frames(40, () => seen.push(rowOpacity()));

    expect(seen[0]).toBeLessThan(0.5);
    expect(seen.at(-1)).toBe(1);
  });

  test("waits for the scroll view to reach a row the reveal has already uncovered", async () => {
    revealBottomPx = 10_000;
    const row = new DOMRect(0, VIEW_BOTTOM_PX + 20, 600, 28);
    const shown = rectOf;
    HTMLElement.prototype.getBoundingClientRect = function rect(this: HTMLElement) {
      return this.querySelector(":scope > [data-work-row]") !== null ? row : shown(this);
    };
    try {
      await mountTurn(runningTurn, true);
      await frames(20);

      expect(rowOpacity()).toBe(0);

      row.y = VIEW_BOTTOM_PX - 28;
      await frames(40);

      expect(rowOpacity()).toBe(1);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = function rect(this: HTMLElement) {
        return rectOf(this);
      };
    }
  });

  test("fades in anyway once a reveal that never reaches it has been waited on long enough", async () => {
    const clock = spyOn(performance, "now").mockImplementation(() => nowMs);
    try {
      await mountTurn(runningTurn, true);
      await frames(60);

      expect(rowOpacity()).toBe(0);

      await frames(80);

      expect(rowOpacity()).toBe(1);
    } finally {
      clock.mockRestore();
    }
  });

  test("shows at once in a turn that was already there", async () => {
    travelPx = 240;
    await mountTurn(runningTurn, false);

    expect(rowOpacity()).toBe(1);
  });
});

describe("the Lead's inline face beside a reply that arrives", () => {
  test("never shows before the reply's text, and fades in with it once the reveal reaches it", async () => {
    revealBottomPx = ROW_TOP_PX + 28;
    await mountTurn(runningTurn, false);
    await renderTurn(repliedTurn, false);
    await frames(4);

    expect(container?.querySelector("[data-inline-face]")).not.toBeNull();
    expect(opacityOf("[data-inline-face]")).toBe(0);
    expect(replyOpacity()).toBe(0);

    revealBottomPx = REPLY_TOP_PX + 14;
    const pairs: Array<readonly [number, number]> = [];
    await frames(40, () => pairs.push([opacityOf("[data-inline-face]"), replyOpacity()]));

    for (const [face, reply] of pairs) expect(face).toBeLessThanOrEqual(reply);
    expect(pairs.at(-1)).toEqual([1, 1]);
  });

  test("stays hidden while the reply's box is uncovered but no words have typed in yet", async () => {
    revealBottomPx = 10_000;
    replyHeightPx = 0;
    await mountTurn(runningTurn, false);
    await renderTurn(repliedTurn, false);
    await frames(20);

    expect(opacityOf("[data-inline-face]")).toBe(0);
    expect(replyOpacity()).toBe(0);

    replyHeightPx = 24;
    const pairs: Array<readonly [number, number]> = [];
    await frames(40, () => pairs.push([opacityOf("[data-inline-face]"), replyOpacity()]));

    for (const [face, reply] of pairs) expect(face).toBeLessThanOrEqual(reply);
    expect(pairs.at(-1)).toEqual([1, 1]);
  });

  test("shows at once beside a reply that was already there", async () => {
    await mountTurn(repliedTurn, false);

    expect(opacityOf("[data-inline-face]")).toBe(1);
    expect(replyOpacity()).toBe(1);
  });
});
