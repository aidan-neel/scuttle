import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import type { ActivityItem, ThreadTurn } from "@scuttle/contracts";
import { ActivityId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { act } from "react";
import type { Root } from "react-dom/client";
import "../../support/happyDomAnimationCancel.ts";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type ClientModule = typeof import("react-dom/client");
type WorkModule = typeof import("../../../src/components/thread/WorkProgress.tsx");
type RollModule = typeof import("../../../src/components/ui/RollingText.tsx");
type GutterModule = typeof import("../../../src/components/thread/botGutter.ts");

let client: ClientModule;
let motion: typeof import("motion/react");
let work: WorkModule;
let roll: RollModule;
let gutter: GutterModule;
let root: Root | null = null;
let getContext: HTMLCanvasElement["getContext"];

/** A hardware WebGL context, so the render-mode check lets the clock roll. */
const fakeGpu = {
  getExtension: (name: string) =>
    name === "WEBGL_debug_renderer_info"
      ? { UNMASKED_RENDERER_WEBGL: 1, UNMASKED_VENDOR_WEBGL: 2 }
      : { loseContext: () => undefined },
  getParameter: () => "Apple M3",
};

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  getContext = HTMLCanvasElement.prototype.getContext;
  Reflect.set(HTMLCanvasElement.prototype, "getContext", () => fakeGpu);
  resetRenderModeCache();
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  work = await import("../../../src/components/thread/WorkProgress.tsx");
  roll = await import("../../../src/components/ui/RollingText.tsx");
  gutter = await import("../../../src/components/thread/botGutter.ts");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.set(HTMLCanvasElement.prototype, "getContext", getContext);
  resetRenderModeCache();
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
  startedAt: ago(12_500),
  modelSelection: {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-sonnet-4-6",
  },
  activities: [],
  approvals: [],
  ...overrides,
});

const step = (status: ActivityItem["status"]): ActivityItem => ({
  id: ActivityId.make(`act-${status}`),
  turnId: TurnId.make("turn-1"),
  threadId: ThreadId.make("thread-1"),
  kind: "file",
  label: "Read src/webhooks/stripe.ts",
  activeLabel: "Reading src/billing/charges.ts",
  status,
  startedAt: ago(5_000),
});

const render = async (turn: ThreadTurn, lead?: boolean) => {
  if (root === null) {
    const host = document.createElement("div");
    document.body.append(host);
    root = client.createRoot(host);
  }
  const next = root;
  await act(async () =>
    next.render(<work.WorkProgress turn={turn} lead={lead ? <span data-face="" /> : null} />),
  );
  return document.querySelector("[data-work-row] button");
};

describe("WorkProgress row", () => {
  test("reads Working for with a rolling clock before the reply's first words", async () => {
    const button = await render(makeTurn());

    expect(button?.textContent).toContain("Working for");
    expect(button?.querySelector("[data-work-live] [data-rolling]")).not.toBeNull();
    expect(document.querySelector(".sr-only")?.textContent).toBe("12s");
  });

  test("is a muted 13px weight-400 row at the column's edge with no spinner", async () => {
    const button = await render(makeTurn());
    const row = button?.parentElement;

    expect(button?.className).toContain("text-[0.8125rem]");
    expect(button?.className).toContain("font-normal");
    expect(button?.className).toContain("text-fg-muted");
    expect(button?.className).not.toContain("font-semibold");
    expect(row?.className).not.toContain("justify-center");
    expect(document.querySelector('svg[aria-label="Working"]')).toBeNull();
  });

  test("freezes into a faint receipt once the reply streams", async () => {
    await render(makeTurn());
    const button = await render(makeTurn({ assistantMessage: "Found it." }));

    expect(button?.textContent).toMatch(/^Worked for 1[23]s/);
    expect(button?.className).toContain("text-fg-faint");
    expect(document.querySelector("[data-work-live]")).toBeNull();
  });

  test("ticks again while a tool runs after the reply started", async () => {
    const button = await render(
      makeTurn({ assistantMessage: "Found it.", activities: [step("running")] }),
    );

    expect(button?.textContent).toContain("Working for");
    expect(document.querySelector("[data-work-live]")).not.toBeNull();
  });

  test("shows the stored duration once the turn settles", async () => {
    const button = await render(
      makeTurn({ status: "completed", assistantMessage: "Done", durationMs: 75_000 }),
    );

    expect(button?.textContent).toBe("Worked for 1m 15s");
  });

  test("reads Worked for 1s, never a bare Worked or 0s, when a settled turn took under a second", async () => {
    const quick = await render(
      makeTurn({ status: "completed", assistantMessage: "Done", durationMs: 0 }),
    );

    expect(quick?.textContent).toBe("Worked for 1s");

    const sub = await render(
      makeTurn({ status: "completed", assistantMessage: "Done", durationMs: 420 }),
    );

    expect(sub?.textContent).toBe("Worked for 1s");
  });

  test("reads Worked for 1s while a sub-second turn's reply is still streaming", async () => {
    const button = await render(makeTurn({ startedAt: ago(300), assistantMessage: "On it" }));

    expect(button?.textContent).toBe("Worked for 1s");
  });

  test("keeps the unit lead on a stopped turn that took under a second", async () => {
    const button = await render(makeTurn({ status: "interrupted", durationMs: 100 }));

    expect(button?.textContent).toBe("Stopped after 1s");
  });

  test("centres the row and puts the Lead's face in the gutter, out of flow", async () => {
    const button = await render(makeTurn(), true);
    const line = button?.parentElement?.parentElement;
    const face = line?.querySelector(":scope > [data-lead-slot]");

    expect(line?.className).toContain("justify-center");
    expect(line?.className).toContain("relative");
    expect(face?.className).toContain("absolute");
    expect(face?.className).toContain("-left-9");
    expect(face?.querySelector("[data-face]")).not.toBeNull();
  });

  test("keeps the same face in the same spot from Working for through the settled reply", async () => {
    await render(makeTurn(), true);
    const working = document.querySelector("[data-lead-slot]");
    const spot = working?.className;

    await render(makeTurn({ assistantMessage: "On it" }), true);
    await render(
      makeTurn({ assistantMessage: "Done", status: "completed", durationMs: 4_000 }),
      true,
    );

    expect(document.querySelector("[data-work-row]")?.getAttribute("data-work-row")).toBe(
      "receipt",
    );
    expect(document.querySelectorAll("[data-lead-slot]").length).toBe(1);
    expect(document.querySelector("[data-lead-slot]")).toBe(working);
    expect(document.querySelector("[data-lead-slot]")?.className).toBe(spot);
  });

  test("tells the view the face landed once its turn has faded in, once per turn id", async () => {
    let shown = "0.4";
    const painted = spyOn(window, "getComputedStyle").mockImplementation(
      () => ({ opacity: shown }) as CSSStyleDeclaration,
    );
    const landed: Array<string> = [];
    const host = document.createElement("div");
    document.body.append(host);
    root = client.createRoot(host);
    const next = root;
    const show = (turn: ThreadTurn) =>
      act(async () =>
        next.render(
          <gutter.LeadFaceLandedContext value={(turnId) => landed.push(turnId)}>
            <work.WorkProgress turn={turn} lead={<span data-face="" />} />
          </gutter.LeadFaceLandedContext>,
        ),
      );
    let now = performance.now();
    const settle = () =>
      act(async () => {
        for (let step = 0; step < 4; step += 1) {
          now += 1000 / 60;
          motion.processFrame(now);
        }
      });
    motion.MotionGlobalConfig.useManualTiming = true;

    try {
      await show(makeTurn());
      await settle();

      expect(landed).toEqual([]);

      shown = "1";
      await settle();
      await show(makeTurn({ assistantMessage: "On it" }));
      await settle();

      expect(landed).toEqual(["turn-1"]);

      await show(makeTurn({ id: TurnId.make("turn-1-server"), assistantMessage: "On it" }));
      await settle();

      expect(landed).toEqual(["turn-1", "turn-1-server"]);
    } finally {
      motion.MotionGlobalConfig.useManualTiming = false;
      painted.mockRestore();
    }
  });

  test("drops the face when the row stops carrying it", async () => {
    await render(makeTurn(), true);
    expect(document.querySelectorAll("[data-lead-slot]").length).toBe(1);

    await render(makeTurn(), false);
    expect(document.querySelector("[data-lead-slot]")).toBeNull();
  });

  test("lists steps with an icon slot, a code pill for the path and no step clocks", async () => {
    const button = await render(makeTurn({ activities: [step("completed"), step("running")] }));
    await act(async () => (button as HTMLButtonElement).click());
    const steps = [...document.querySelectorAll("ol li button")];

    expect(steps.map((node) => node.textContent)).toEqual([
      "Read src/webhooks/stripe.ts",
      "Reading src/billing/charges.ts",
    ]);
    expect(
      steps.every((node) => node.querySelector("code")?.className.includes("rounded-[5px]")),
    ).toBe(true);
  });
});

describe("RollingText", () => {
  const renderText = async (text: string, live: boolean) => {
    const host = document.createElement("div");
    document.body.append(host);
    root = client.createRoot(host);
    const next = root;
    await act(async () => next.render(<roll.RollingText text={text} live={live} />));
    return host;
  };

  test("gives each digit its own clipped slot in tabular numerals while live", async () => {
    const host = await renderText("1m 05s", true);
    const slots = host.querySelectorAll("[data-rolling] > .inline-grid");

    expect(slots.length).toBe(3);
    expect(host.querySelector("[data-rolling]")?.className).toContain("tabular-nums");
  });

  test("shows plain tabular text once the clock stops", async () => {
    const host = await renderText("24s", false);

    expect(host.querySelector("[data-rolling]")).toBeNull();
    expect(host.textContent).toBe("24s");
  });
});
