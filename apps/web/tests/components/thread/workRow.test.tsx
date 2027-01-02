import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { ActivityItem, ThreadTurn } from "@scuttle/contracts";
import { ActivityId, ApprovalId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { act } from "react";
import type { Root } from "react-dom/client";
import "../../support/happyDomAnimationCancel.ts";
import { initRenderMode, resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type ClientModule = typeof import("react-dom/client");
type WorkModule = typeof import("../../../src/components/thread/WorkProgress.tsx");
type RollModule = typeof import("../../../src/components/ui/RollingText.tsx");

let client: ClientModule;
let motion: typeof import("motion/react");
let work: WorkModule;
let roll: RollModule;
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
  initRenderMode();
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  work = await import("../../../src/components/thread/WorkProgress.tsx");
  roll = await import("../../../src/components/ui/RollingText.tsx");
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

const step = (status: ActivityItem["status"], id: string = status): ActivityItem => ({
  id: ActivityId.make(`act-${id}`),
  turnId: TurnId.make("turn-1"),
  threadId: ThreadId.make("thread-1"),
  kind: "file",
  label: "Read src/webhooks/stripe.ts",
  activeLabel: "Reading src/billing/charges.ts",
  status,
  startedAt: ago(5_000),
});

const render = async (turn: ThreadTurn, sender?: string, pendingSecret = false) => {
  if (root === null) {
    const host = document.createElement("div");
    document.body.append(host);
    root = client.createRoot(host);
  }
  const next = root;
  await act(async () =>
    next.render(<work.WorkProgress turn={turn} sender={sender} pendingSecret={pendingSecret} />),
  );
  return document.querySelector<HTMLButtonElement>("[data-work-row] button");
};

describe("WorkProgress row", () => {
  test("spins beside a thread's running clock, but not beside a bot's", async () => {
    const thread = await render(makeTurn());
    expect(thread?.querySelector('svg[role="img"]')).not.toBeNull();

    const bot = await render(makeTurn(), "Scout");
    expect(bot?.querySelector('svg[role="img"]')).toBeNull();
  });

  test.each(["question", "permission", "secret"] as const)(
    "pauses for a %s and resumes",
    async (kind) => {
      const turn = makeTurn({
        activities: [step("completed")],
        assistantMessage: "Ready",
        startedAt: ago(10),
      });
      const approvals: ThreadTurn["approvals"] =
        kind === "secret"
          ? []
          : [
              {
                id: ApprovalId.make("approval"),
                threadId: turn.threadId,
                turnId: turn.id,
                kind,
                title: "Continue?",
                status: "pending",
                options: [],
                createdAt: turn.startedAt,
              },
            ];
      const button = await render({ ...turn, approvals }, "Pip", kind === "secret");

      expect(button?.textContent).toBe("Waiting for an answer");
      expect(button?.closest("[aria-hidden=true]")).toBeNull();

      const resumed = await render(
        { ...turn, approvals: approvals.map((a) => ({ ...a, status: "resolved" })) },
        "Pip",
      );
      expect(resumed?.textContent).toContain("Working for");
      expect(resumed?.closest("[aria-hidden=true]")).toBeNull();
    },
  );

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

  test("keeps reading Working for when a running turn pauses after partial reply text", async () => {
    await render(makeTurn());
    const button = await render(makeTurn({ assistantMessage: "Found it." }));

    expect(button?.textContent).toMatch(/^Working for/);
    expect(button?.className).toContain("text-fg-muted");
    expect(document.querySelector("[data-work-row]")?.getAttribute("data-work-row")).toBe(
      "working",
    );
    expect(document.querySelector(".sr-only")?.textContent).toMatch(/^1[23]s$/);
  });

  test("keeps reading Working for while the model thinks after partial reply text", async () => {
    const thought: ActivityItem = { ...step("running"), kind: "thinking" };
    const button = await render(
      makeTurn({ assistantMessage: "Found it.", activities: [step("completed"), thought] }),
    );

    expect(button?.textContent).toMatch(/^Working for/);
    expect(document.querySelector("[data-work-live]")).not.toBeNull();
  });

  test("a lead's row opens its thinking and steps, running or stopped", async () => {
    const activities = [step("completed"), step("running")];
    const thinkingText = "Weighing the cache key.";
    const button = await render(makeTurn({ activities, thinkingText }), "Pip");

    expect(button?.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector("[data-work-steps]")).toBeNull();

    await act(async () => button?.click());
    expect(document.querySelector("[data-work-thinking]")?.textContent).toBe(thinkingText);
    expect(document.querySelectorAll("[data-work-steps] li")).toHaveLength(2);

    await render(makeTurn({ status: "interrupted", activities, thinkingText }), "Pip");
    expect(document.querySelector("[data-work-thinking]")?.textContent).toBe(thinkingText);
  });

  test("a lead's row the user opened stays after the reply, and can still be closed", async () => {
    const turn = makeTurn({ thinkingText: "Weighing the cache key." });
    const button = await render(turn, "Pip");
    await act(async () => button?.click());

    const settled = await render({ ...turn, status: "completed", durationMs: 20_000 }, "Pip");
    expect(settled?.textContent).toBe("Worked for 20s");
    expect(document.querySelector("[data-work-thinking]")).not.toBeNull();

    await act(async () => settled?.click());
    expect(settled?.getAttribute("aria-expanded")).toBe("false");
  });

  test("shows nothing beside a completed bot reply, whatever work it took", async () => {
    await render(
      makeTurn({
        status: "completed",
        assistantMessage: "Hi",
        activities: [step("completed")],
        durationMs: 2_000,
      }),
      "Pip",
    );

    expect(document.body.firstElementChild?.childElementCount).toBe(0);
  });

  test("a bot row keeps its height without a label when it finishes, so the reply holds still", async () => {
    const turn = makeTurn({ assistantMessage: "Hi" });
    const button = await render(turn, "Pip");
    expect(button?.closest(".h-4\\.5")).not.toBeNull();

    await render({ ...turn, status: "completed" }, "Pip");

    const slot = document.body.firstElementChild?.firstElementChild;
    expect(slot?.classList.contains("h-4.5")).toBe(true);
    expect(slot?.getAttribute("aria-hidden")).toBe("true");
    expect(slot?.textContent).toBe("");
  });

  test("a running bot turn still reads Working for with its clock", async () => {
    const button = await render(makeTurn({ activities: [step("running")] }), "Pip");

    expect(button?.textContent).toMatch(/^Working for/);
    expect(button?.textContent).not.toContain("Pip");
  });

  test("turns into a faint Worked for receipt once the running turn completes", async () => {
    await render(makeTurn({ assistantMessage: "Found it." }));
    const button = await render(
      makeTurn({ status: "completed", assistantMessage: "Found it.", durationMs: 42_000 }),
    );

    expect(button?.textContent).toBe("Worked for 42s");
    expect(button?.className).toContain("text-fg-faint");
    expect(document.querySelector("[data-work-live]")).toBeNull();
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

  test("keeps the unit lead on a stopped turn that took under a second", async () => {
    const button = await render(makeTurn({ status: "interrupted", durationMs: 100 }));

    expect(button?.textContent).toBe("Stopped after 1s");
  });

  test("starts the row at the reading column's edge, where the reply begins", async () => {
    const button = await render(makeTurn());
    const row = document.querySelector("[data-work-row]");

    expect(button?.parentElement?.parentElement?.className).not.toContain("justify-center");
    expect(row?.className).not.toContain("ml-");
  });

  test("insets a bot's whole row to the reply bubble's text", async () => {
    const button = await render(makeTurn({ activities: [step("running")] }), "Pip");
    const row = document.querySelector("[data-work-row]");

    expect(row?.className).toContain("ml-9");
    expect(button?.parentElement?.parentElement?.className).not.toContain("ml-9");
  });

  test("starts collapsed while a running turn has steps", async () => {
    const button = await render(makeTurn({ activities: [step("completed"), step("running")] }));

    expect(button?.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector("[data-work-steps]")).toBeNull();
  });

  test("lists live steps under Working for once opened, with a code pill and a clock only on the running step", async () => {
    const button = await render(makeTurn({ activities: [step("completed"), step("running")] }));
    await act(async () => (button as HTMLButtonElement).click());
    const steps = [...document.querySelectorAll("[data-work-steps='live'] ol li button")];

    expect(steps.map((node) => node.querySelector("span.truncate")?.textContent)).toEqual([
      "Read src/webhooks/stripe.ts",
      "Reading src/billing/charges.ts",
    ]);
    expect(
      steps.every((node) => node.querySelector("code")?.className.includes("bg-(--code-pill-bg)")),
    ).toBe(true);
    expect(steps[0]?.querySelector("[data-step-clock]")).toBeNull();
    expect(steps[1]?.querySelector("[data-step-clock]")?.textContent).toBe("5s");
  });

  test("stays closed while a running turn only thinks, and shows the thought when opened", async () => {
    const button = await render(makeTurn({ thinkingText: "Weighing the cache key." }));

    expect(button?.getAttribute("aria-expanded")).toBe("false");

    await act(async () => (button as HTMLButtonElement).click());

    expect(document.querySelector("[data-work-steps='trace']")?.textContent).toContain(
      "Weighing the cache key.",
    );
  });

  test("keeps the latest six steps while live and counts the earlier ones", async () => {
    const many = Array.from({ length: 9 }, (_, index) => step("completed", `done-${index}`));
    const button = await render(makeTurn({ activities: many }));
    await act(async () => (button as HTMLButtonElement).click());

    expect(document.querySelectorAll("ol li").length).toBe(6);
    expect(document.querySelector("[data-work-steps]")?.textContent).toContain("3 earlier steps");
  });

  test("settles into a closed receipt when the user never opened the row", async () => {
    await render(makeTurn({ activities: [step("running")] }));
    const button = await render(
      makeTurn({ status: "completed", activities: [step("completed")], durationMs: 9_000 }),
    );

    expect(button?.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector("[data-work-steps]")).toBeNull();
  });

  test("keeps the trace open after completion when the user opened it during the turn", async () => {
    const button = await render(makeTurn({ activities: [step("running")] }));
    await act(async () => (button as HTMLButtonElement).click());
    await render(makeTurn({ status: "completed", activities: [step("completed")] }));

    expect(button?.getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelector("[data-work-steps='trace']")).not.toBeNull();
  });

  test("stays closed after completion when the user closed the live steps", async () => {
    const button = await render(makeTurn({ activities: [step("running")] }));
    await act(async () => (button as HTMLButtonElement).click());
    await act(async () => (button as HTMLButtonElement).click());

    expect(document.querySelector("[data-work-steps]")).toBeNull();

    await render(makeTurn({ status: "completed", activities: [step("completed")] }));

    expect(button?.getAttribute("aria-expanded")).toBe("false");
  });

  test("sweeps one shimmer over the whole label and none over its glyphs while running", async () => {
    const button = await render(makeTurn());
    const shimmer = button?.querySelector("[data-shimmer]");

    expect(shimmer?.textContent).toContain("Working for");
    expect(shimmer?.querySelector("[data-rolling]")).not.toBeNull();
    expect(document.querySelectorAll("[data-shimmer]").length).toBe(1);
  });

  test("points its chevron right while closed and down once opened", async () => {
    const button = await render(makeTurn({ activities: [step("running")] }));
    const chevron = () => button?.querySelector("svg.size-3");

    expect(chevron()?.getAttribute("class")).not.toContain("rotate-90");

    await act(async () => (button as HTMLButtonElement).click());

    expect(chevron()?.getAttribute("class")).toContain("rotate-90");
  });

  test.each([
    ["running", "Working for"],
    ["completed", "Worked for"],
    ["interrupted", "Stopped after"],
  ] as const)("a %s row reads only its duration, whatever the turn did", async (status, lead) => {
    const failed = { ...step("failed", "broken"), kind: "error", label: "Ran bun test" } as const;
    const compacted = { ...step("completed", "compacted"), kind: "compaction" } as const;
    const button = await render(
      makeTurn({
        status,
        durationMs: 75_000,
        costUsd: 0.42,
        thinkingText: "Weighing the cache key.",
        activities: [step("completed"), compacted, failed, step("running")],
      }),
    );
    const label = button?.querySelector(".sr-only")?.textContent ?? "1m 15s";

    expect(button?.textContent?.startsWith(lead)).toBe(true);
    expect(button?.textContent).not.toMatch(/·|\$|failed|Thinking|Reading|compacted/);
    expect(label).toMatch(status === "running" ? /^1[23]s$/ : /^1m 15s$/);
    expect(button?.querySelector("svg.size-3")).not.toBeNull();
  });

  test("marks a failed step once the row is opened", async () => {
    const failed = { ...step("failed", "broken"), label: "Ran bun test" };
    const button = await render(
      makeTurn({
        status: "completed",
        durationMs: 75_000,
        activities: [step("completed"), failed],
      }),
    );
    expect(button?.textContent).toBe("Worked for 1m 15s");

    await act(async () => button?.click());

    const marked = [...document.querySelectorAll("ol li")].filter((row) =>
      row.textContent?.includes("Failed"),
    );
    expect(marked.map((row) => row.textContent)).toEqual(["Ran bun testFailed"]);
  });

  test("ends each settled step with how long it took", async () => {
    const slow = { ...step("completed", "slow"), durationMs: 4_000 };
    const quick = { ...step("completed", "quick"), durationMs: 200 };
    const button = await render(
      makeTurn({ status: "completed", durationMs: 9_000, activities: [slow, quick] }),
    );
    await act(async () => (button as HTMLButtonElement).click());
    const took = [...document.querySelectorAll("ol li")].map(
      (node) => node.querySelector("[data-step-took]")?.textContent ?? null,
    );

    expect(took).toEqual(["4s", null]);
  });

  test("opens by itself on a failure", async () => {
    const button = await render(
      makeTurn({ activities: [step("failed")], status: "failed", error: "Exited" }),
    );
    expect(button?.getAttribute("aria-expanded")).toBe("true");
  });

  test("opens by itself when the turn waits on the reader, and stays closed if they close it", async () => {
    const button = await render(
      makeTurn({
        activities: [step("completed")],
        approvals: [
          {
            id: ApprovalId.make("a"),
            threadId: ThreadId.make("thread-1"),
            turnId: TurnId.make("turn-1"),
            kind: "permission",
            title: "Run command",
            options: [{ id: "accept", label: "Allow" }],
            status: "pending",
            createdAt: new Date().toISOString(),
          },
        ],
      }),
    );
    expect(button?.getAttribute("aria-expanded")).toBe("true");

    await act(async () => button?.click());
    expect(button?.getAttribute("aria-expanded")).toBe("false");
  });

  test("drops the shimmer once the turn settles", async () => {
    await render(makeTurn());
    await render(makeTurn({ status: "completed", durationMs: 4_000 }));

    expect(document.querySelector("[data-shimmer]")).toBeNull();
  });

  test("drops the shimmer on a software renderer", async () => {
    Reflect.set(HTMLCanvasElement.prototype, "getContext", () => null);
    resetRenderModeCache();
    try {
      initRenderMode();
      await render(makeTurn());

      expect(document.querySelector("[data-work-live]")).not.toBeNull();
      expect(document.querySelector("[data-shimmer]")).toBeNull();
    } finally {
      Reflect.set(HTMLCanvasElement.prototype, "getContext", () => fakeGpu);
      resetRenderModeCache();
      await act(async () => initRenderMode());
    }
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
