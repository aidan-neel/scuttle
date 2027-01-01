import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { CaptainFacet, CaptainGoal, CaptainSwarm, GoalMetricPoint } from "@scuttle/contracts";
import { DriveRevisionId, GoalId, GoalPointId, SwarmId, ThreadId } from "@scuttle/shared/ids";
import { act, type ReactNode, useLayoutEffect, useState } from "react";
import type { Root } from "react-dom/client";
import type { CaptainSettingsModalProps } from "../src/components/captains/settings/index.ts";
import * as driveModel from "../src/components/captains/settings/driveModel.ts";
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
let settings: typeof import("../src/components/captains/settings/index.ts");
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
  settings = await import("../src/components/captains/settings/index.ts");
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
const CREW = "CREW.md";
const stamps = { createdAt: AT, updatedAt: AT };

const unset = { description: null, alias: null, checkInIntervalMinutes: null, legacyAgentId: null };
const captain: CaptainFacet = {
  ...unset,
  name: "Rook",
  avatar: { kind: "preset", shape: "orb", color: "orange" },
  visibility: "private",
  drivePath: "~/.scuttle/drive/captains/rook",
  limits: { maxBudgetUsd: 40, maxTurns: 200, maxConcurrentCrew: 4, allowedModels: [] },
  defaultModelStack: {},
  pinned: false,
};

const files = ["skills/review.md", "pages/replay-rules.md", "NOTES.md", CREW, "AGENTS.md"];
const entries = [
  ...["skills", "pages"].map((path) => ({ path, kind: "dir" as const })),
  ...files.map((path) => ({ path, kind: "file" as const })),
].map((entry) => ({ ...entry, sizeBytes: 1, updatedAt: AT }));

const LATEST = DriveRevisionId.make("c81e4f0aaaa");
const OLDER = DriveRevisionId.make("7ad2093bbbb");
const revision = { timestamp: AT, changedPaths: [CREW] };

const MARKDOWN =
  "# Working with the crew\n\nRead `src`.\n\n## Who does what\n\n- **Codex** reviews";

const drive = () => ({
  entries,
  path: CREW,
  revisions: [
    { ...revision, id: LATEST, message: "Cap pull requests", author: "captain" as const },
    { ...revision, id: OLDER, message: "First version", author: "you" as const },
  ],
  readers: ["claude", "codex"] as const,
  onPathChange: mock((_path: string) => undefined),
  onSave: mock(async (_path: string, _content: string) => undefined),
  onAdd: mock(async (_path: string) => undefined),
  onRestore: mock(async (_id: DriveRevisionId, _path: string) => undefined),
  onPreview: mock(async (_id: DriveRevisionId, _path: string) => "# The old rules"),
});

const stored = { scope: "captain", scopeId: "rook", path: CREW, updatedAt: AT } as const;
const driveFile = (content: string) => ({ ...stored, content, revisionId: LATEST });

function Modal({
  data = drive(),
  ...props
}: Partial<CaptainSettingsModalProps> & { readonly data?: ReturnType<typeof drive> }) {
  const [content, setContent] = useState(MARKDOWN);
  return (
    <settings.CaptainSettingsModal
      open
      onOpenChange={noop}
      captain={captain}
      models={[]}
      onUpdate={done}
      drive={{
        kind: "ready",
        value: {
          ...data,
          file: driveFile(content),
          onSave: async (path, next) => {
            await data.onSave(path, next);
            setContent(next);
          },
        },
      }}
      automations={{ items: [], onToggle: noop, onAdd: noop }}
      skills={{ skills: [], servers: [], onToggleSkill: noop, onToggleServer: noop }}
      issues={{ items: [], onOpen: noop, onAdd: noop }}
      danger={{ onDemote: noop, onArchive: noop }}
      {...props}
    />
  );
}

const currentPane = () =>
  query('nav[aria-label="Settings"] [aria-current="page"]')?.textContent ?? "";

const renderDrive = async (data = drive(), draft?: string) => {
  await render(<Modal data={data} />);
  await click("Drive");
  if (draft === undefined) return;
  await click("Edit");
  await type("textarea", draft);
};

describe("CaptainSettingsModal", () => {
  test("opens each of the eight panes", async () => {
    await render(<Modal />);
    const nav = find('nav[aria-label="Settings"]');
    const names = [...nav.querySelectorAll("button")].map(({ textContent }) => textContent ?? "");
    expect(names.join()).toBe(
      "Identity,Drive,Limits,Automations,Models,Skills & MCP,Issues,Danger",
    );
    for (const name of names) {
      await click(name);
      expect(currentPane()).toBe(name);
      expect(nav.nextElementSibling?.querySelector("h2")?.textContent).toBe(name);
    }
  });

  test("closes on Escape", async () => {
    const onOpenChange = mock((_open: boolean) => undefined);
    await render(<Modal onOpenChange={onOpenChange} />);
    await press(find('[role="dialog"]'), "Escape");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  test("asks before an unsaved Drive edit is lost", async () => {
    await renderDrive(drive(), "# Changed");
    await click("Limits");
    expect(currentPane()).toBe("Drive");
    await click("Discard");
    expect(currentPane()).toBe("Limits");
  });

  test("puts a failed change back and says so", async () => {
    await render(<Modal onUpdate={offline} />);
    await click("Shared");
    expect(findButton("Private")?.getAttribute("aria-checked")).toBe("true");
    expect(find('[role="alert"]').textContent).toBe("Couldn't save");
  });
});

describe("DrivePane", () => {
  test("renders Markdown with serif headings", async () => {
    await renderDrive();
    expect(find("article h1").className).toContain("type-serif-h1");
    expect(find("article h2").className).toContain("type-serif-h2");
    expect(find("article strong").textContent).toBe("Codex");
    expect(find("article code").textContent).toBe("src");
  });

  test("keeps raw HTML as text and drops unsafe links", async () => {
    const content =
      '<img src="x" onerror="boom()">\n\n[bad](javascript:boom()) [ok](https://a.dev)';
    const pane = { ...drive(), captain, file: driveFile(content) };
    await render(<settings.DrivePane {...pane} renderHeader={(tools) => tools} />);
    expect(exists("article img")).toBe(false);
    const links = [...document.querySelectorAll("article a")];
    expect(links.map(({ textContent }) => textContent)).toEqual(["ok"]);
  });

  test("edits and saves the open file", async () => {
    const data = drive();
    await renderDrive(data, MARKDOWN);
    expect(findButton("Save")?.disabled).toBe(true);
    await type("textarea", "# New rules");
    await click("Save");
    expect(data.onSave).toHaveBeenCalledWith(CREW, "# New rules");
    expect(exists("textarea")).toBe(false);
    expect(find("article h1").textContent).toBe("New rules");
  });

  test("keeps the draft when saving fails", async () => {
    const data = drive();
    data.onSave.mockImplementation(offline);
    await renderDrive(data, "# New rules");
    await click("Save");
    expect(find('[role="alert"]').textContent).toBe("Couldn't save");
    expect(find("textarea")).toHaveProperty("value", "# New rules");
  });

  test("previews an older revision and restores it", async () => {
    const data = drive();
    await renderDrive(data);
    expect(findButton("Restore") === undefined).toBe(true);
    await clickOn(find('[aria-label^="First version"]'));
    expect(data.onPreview).toHaveBeenCalledWith(OLDER, CREW);
    expect(find("article h1").textContent).toBe("The old rules");
    await click("Restore");
    expect(data.onRestore).toHaveBeenCalledWith(OLDER, CREW);
    expect(findButton("Restore") === undefined).toBe(true);
  });

  test("orders the tree, counts closed folders and opens them for a search", () => {
    const closed = new Set(["skills"]);
    const rows = driveModel.driveRows(entries, closed, "");
    expect(rows.map(({ path }) => path).join()).toBe(
      "AGENTS.md,CREW.md,NOTES.md,pages,pages/replay-rules.md,skills",
    );
    expect(rows.at(-1)?.fileCount).toBe(1);
    const found = driveModel.driveRows(entries, closed, "review");
    expect(found.map(({ path }) => path)).toEqual(["skills", "skills/review.md"]);
  });

  test("accepts only new file names inside the Drive", () => {
    expect(driveModel.newDrivePath("pages/plan", entries)).toBe("pages/plan.md");
    for (const bad of ["", "/etc/hosts", "../up", "a//b", ".git/config", "crew.md"]) {
      expect(driveModel.newDrivePath(bad, entries)).toBeNull();
    }
  });

  test("shortens revision times", () => {
    const now = new Date(2027, 0, 1, 12).getTime();
    const at = (day: number) => new Date(2027, 0, day, 11).toISOString();
    expect(driveModel.formatRevisionTime(at(0), now)).toBe("Yesterday");
    expect(driveModel.formatRevisionTime(at(-2), now)).toBe("Tue");
    expect(driveModel.formatRevisionTime(at(-19), now)).toBe("12 Dec");
  });
});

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
