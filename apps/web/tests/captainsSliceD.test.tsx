import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { CaptainGoal, CaptainSwarm, GoalMetricPoint } from "@scuttle/contracts";
import { GoalId, GoalPointId, SwarmId, ThreadId } from "@scuttle/shared/ids";
import { act, type ReactNode, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import * as chartModel from "../src/components/captains/swarms/goalChartModel.ts";
import type { GoalsPaneProps, ServicesPaneProps } from "../src/components/captains/swarms/index.ts";
import { draftToLimits, limitsToDraft } from "../src/components/captains/swarms/swarmLimits.ts";
import { resetRenderModeCache } from "../src/lib/renderMode.ts";
import "./support/happyDomAnimationCancel.ts";

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);
const noop = () => undefined;
const done = async () => undefined;
const offline = () => Promise.reject(new Error("offline"));

let isoLayoutEffect: Record<string, unknown>;
let client: typeof import("react-dom/client");
let motion: typeof import("motion/react");
let swarms: typeof import("../src/components/captains/swarms/index.ts");
let root: Root | null = null;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  swarms = await import("../src/components/captains/swarms/index.ts");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 30)));

const render = async (node: ReactNode) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(node));
  await settle();
};

const query = (selector: string) => document.querySelector<HTMLElement>(selector);

const find = (selector: string): HTMLElement => {
  const element = query(selector);
  if (element === null) throw new Error(`Expected ${selector} to be rendered`);
  return element;
};

const exists = (selector: string) => query(selector) !== null;

const findButton = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button, [role="radio"]')].find(
    (button) => button.getAttribute("aria-label") === name || button.textContent === name,
  );

const clickOn = async (element: HTMLElement | undefined) => {
  if (element === undefined) throw new Error("Expected something to click");
  await act(async () => element.click());
  await settle();
};
const click = (name: string) => clickOn(findButton(name));

const press = async (element: HTMLElement, key: string) => {
  await act(async () =>
    element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })),
  );
  await settle();
};

const type = async (selector: string, value: string) => {
  const field = find(selector);
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

const AT = "2026-12-30T09:00:00.000Z";
const stamps = { createdAt: AT, updatedAt: AT };

const fresh = { goalId: null, proposalAskId: null, models: [], crewThreadIds: [] };
const swarm: CaptainSwarm = {
  ...fresh,
  ...stamps,
  id: SwarmId.make("swarm-1"),
  captainThreadId: ThreadId.make("thread-1"),
  status: "proposed",
  pattern: "hillclimb",
  title: "Get deliveries under 200 ms",
  brief: "One change per run.",
  plannedWorkers: 4,
  maxBudgetUsd: 15,
  maxTurnsPerWorker: 40,
};
const look = { motif: "ring", color: "green" } as const;

const worker = { id: "a", look, task: "Page by cursor", slot: 3, modelLabel: "Opus" };
const proposed = {
  swarm,
  goalKey: "goal:p95-latency",
  workers: [{ ...worker, providerKind: "claude" as const }],
  progress: { working: 3, spentUsd: 2.4 },
  onDismiss: done,
};

describe("SwarmProposalCard", () => {
  test("edits the limits in place, then launches with them", async () => {
    const onApprove = mock(done);
    await render(<swarms.SwarmProposalCard {...proposed} onApprove={onApprove} />);
    expect(document.body.textContent).toContain("slot 03");
    expect(exists("input")).toBe(false);

    await click("Edit plan");
    await type('input[aria-label="Budget"]', "0x");
    expect(findButton("Approve & launch")?.disabled).toBe(true);
    await type('input[aria-label="Budget"]', "9.50");
    await type('input[aria-label="Workers"]', "3");
    await click("Done");
    expect(document.body.textContent).toContain("$9.50");

    await click("Approve & launch");
    const limits = { maxBudgetUsd: 9.5, maxTurnsPerWorker: 40, plannedWorkers: 3 };
    expect(onApprove).toHaveBeenCalledWith(limits);
    expect(findButton("Approve & launch") === undefined).toBe(true);
    expect(find('[role="status"]').textContent).toBe("3 working$2.40 of $9.50");
  });

  test("stays a proposal when launching fails", async () => {
    await render(<swarms.SwarmProposalCard {...proposed} onApprove={offline} />);
    await click("Approve & launch");
    expect(find('[role="alert"]').textContent).toBe("Couldn't launch");
    expect(findButton("Approve & launch")?.disabled).toBe(false);
  });

  test("never lets a proposed limit be blanked out", () => {
    const draft = limitsToDraft(swarm);
    expect(draftToLimits({ ...draft, maxBudgetUsd: "" }, swarm)).toBeNull();
    expect(draftToLimits({ ...draft, plannedWorkers: "0" }, swarm)).toBeNull();
    const uncapped = { ...swarm, maxBudgetUsd: null };
    expect(draftToLimits(limitsToDraft(uncapped), uncapped)?.maxBudgetUsd).toBeNull();
  });
});

const goal: CaptainGoal = {
  id: GoalId.make("goal-1"),
  threadId: ThreadId.make("thread-1"),
  key: "goal:p95-latency",
  title: "Get deliveries under 200 ms",
  kind: "metric",
  metricName: "p95",
  unit: "ms",
  direction: "lower",
  targetValue: 200,
  currentValue: null,
  criteria: [
    { id: "order", label: "Replays keep their order", done: true },
    { id: "resend", label: "Dead letters can be resent", done: false },
  ],
  status: "active",
  ...stamps,
};
const points: ReadonlyArray<GoalMetricPoint> = [640, 588, 611, 312].map((value, index) => ({
  id: GoalPointId.make(`point-${index}`),
  goalId: goal.id,
  value,
  label: `Change ${index + 1}`,
  commitSha: null,
  threadId: null,
  recordedAt: new Date(Date.parse(AT) + index * 60_000).toISOString(),
}));

const idleGoal = { goal, points: [], onStatusChange: noop, onToggleCriterion: noop };
const renderGoals = (props: Partial<GoalsPaneProps>) =>
  render(<swarms.GoalsPane {...idleGoal} {...props} />);

describe("GoalsPane", () => {
  test("plots kept, reverted and latest runs against the target", async () => {
    await renderGoals({ points });
    const marks = (kind: string) => document.querySelectorAll(`[data-run="${kind}"]`).length;
    expect([marks("kept"), marks("reverted"), marks("latest")]).toEqual([2, 1, 1]);
    expect(find("polyline").getAttribute("points")?.split(" ")).toHaveLength(3);
    expect(exists('[data-chart="target"]')).toBe(true);
    expect(document.body.textContent).toContain("51% lower");
    expect(find("tbody tr").textContent).toBe("4Change 4312 msKept");
  });

  test("moves the crosshair run by run from the keyboard", async () => {
    await renderGoals({ points });
    const chart = find('[role="slider"]');
    await act(async () => chart.focus());
    expect(exists('[data-chart="crosshair"]')).toBe(false);
    await press(chart, "ArrowLeft");
    expect(chart.getAttribute("aria-valuetext")).toBe("Run 4, Change 4, 312 ms, Kept");
    await press(chart, "ArrowLeft");
    expect(find('[data-chart="tooltip"]').textContent).toBe("611 msChange 3Run 3, reverted");
    await press(chart, "Home");
    await press(chart, "ArrowRight");
    expect(chart.getAttribute("aria-valuenow")).toBe("2");
    await press(chart, "Escape");
    expect(exists('[data-chart="crosshair"]')).toBe(false);
  });

  test("pauses the goal", async () => {
    const onStatusChange = mock((_status: string) => undefined);
    await renderGoals({ onStatusChange });
    expect(document.body.textContent).toContain("No runs yet");
    await click("Pause");
    expect(onStatusChange).toHaveBeenCalledWith("paused");
  });

  test("shows criteria only for an outcome goal and toggles them", async () => {
    const onToggleCriterion = mock((_id: string, _done: boolean) => undefined);
    await renderGoals({ goal: { ...goal, kind: "outcome" }, onToggleCriterion });
    expect(document.body.textContent).toContain("1 of 2");
    const boxes = document.querySelectorAll<HTMLElement>('[role="checkbox"]');
    expect([...boxes].map((box) => box.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    await act(async () => boxes[1]?.click());
    expect(onToggleCriterion).toHaveBeenCalledWith("resend", true);
  });

  test("derives runs, delta and round gridlines", () => {
    const higher = chartModel.goalRuns(points, "higher");
    expect(higher.map(({ kept }) => kept)).toEqual([true, false, false, false]);
    expect(chartModel.goalDelta(higher)).toBeNull();
    expect(chartModel.gridTicks([640, 312, 200])).toEqual([0, 200, 400, 600, 800]);
    expect(chartModel.gridTicks([99.1, 99.6])[0]).toBeGreaterThan(90);
    for (const values of [[0], [5], [-3, 4], [0.02, 0.09], [1e6]]) {
      const ticks = chartModel.gridTicks(values);
      expect(ticks).toHaveLength(5);
      expect(ticks[0]).toBeLessThanOrEqual(Math.min(...values));
      expect(ticks.at(-1)).toBeGreaterThanOrEqual(Math.max(...values));
    }
  });
});

const idle = {
  slots: [],
  keepAwake: false,
  overlaps: [],
  onKeepAwakeChange: noop,
  onCompare: noop,
};
const renderServices = (props: Partial<ServicesPaneProps>) =>
  render(<swarms.ServicesPane {...idle} {...props} />);

describe("ServicesPane", () => {
  const overlaps = [{ path: "src/queue.ts", crew: [{ name: "Index", look }] }];

  test("lists slots with their ports and toggles Keep awake", async () => {
    const onKeepAwakeChange = mock((_awake: boolean) => undefined);
    const slot = { slot: 3, look, branch: "relay/batch-lookups", health: "healthy" } as const;
    await renderServices({ slots: [slot], onKeepAwakeChange });
    for (const text of ["slot 03", "relay/batch-lookups", "20060", "20061"]) {
      expect(document.body.textContent).toContain(text);
    }
    expect(exists('[aria-label="Healthy"]')).toBe(true);
    expect(exists('[aria-label="Merge overlap"]')).toBe(false);
    await act(async () => find('[role="switch"]').click());
    expect(onKeepAwakeChange).toHaveBeenCalledWith(true);
  });

  test("shows the files two Crew both touch", async () => {
    const onCompare = mock(noop);
    await renderServices({ overlaps, onCompare });
    expect(find('[aria-label="Merge overlap"]').textContent).toContain("src/queue.ts");
    await click("Compare");
    expect(onCompare).toHaveBeenCalledTimes(1);
  });
});
