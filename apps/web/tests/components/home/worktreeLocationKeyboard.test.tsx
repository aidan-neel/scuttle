import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { Thread, ThreadWorktreeStatus, WorktreeInfo } from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { ThreadLocationControl } from "../../../src/components/home/useThreadLocationControls.ts";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type PopoverModule = typeof import("../../../src/components/home/WorktreeLocationPopover.tsx");

const PATH = "/repo/worktrees/feature-abc123";
const PLATFORM = Bun.resolveSync("../../../src/lib/platformEvents.ts", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/popover", import.meta.dir),
);

const THREAD: Thread = {
  id: ThreadId.make("thread-1"),
  projectId: ProjectId.make("project-1"),
  projectName: "repo",
  title: "Feature",
  runtime: "worktree",
  branch: "scuttle/feature-abc123",
  worktreePath: PATH,
  cwd: PATH,
  modelSelection: {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-opus-5-5",
  },
  runtimeMode: "auto",
  interactionMode: "default",
  status: { kind: "idle" },
  createdAt: "2026-12-04T00:00:00.000Z",
  updatedAt: "2026-12-04T00:00:00.000Z",
};

const STATUS: ThreadWorktreeStatus = {
  attached: true,
  path: PATH,
  exists: true,
  branch: THREAD.branch,
  projectRoot: "/repo",
  startFromOriginDefault: true,
  dirty: false,
  ownedByThread: true,
  changedFileCount: 0,
  changedFiles: [],
  cwd: PATH,
  movesAtNextTurn: false,
  restorable: false,
};

const WORKTREES: ReadonlyArray<WorktreeInfo> = [
  { path: "/repo", branch: "main", head: "abc1234def", isMain: true, isBare: false },
  { path: PATH, branch: THREAD.branch, head: "abc1234def", isMain: false, isBare: false },
  {
    path: "/repo/worktrees/old-1a2b",
    branch: "scuttle/old",
    head: "abc1234def",
    isMain: false,
    isBare: false,
  },
  {
    path: "/repo/worktrees/stale-3c4d",
    branch: "scuttle/stale",
    head: "abc1234def",
    isMain: false,
    isBare: false,
  },
];

const MAIN_ROWS = [
  "Move to new worktree",
  "Attach existing worktree",
  "Switch to local checkout",
  "Manage worktrees",
];

let served: ReadonlyArray<WorktreeInfo> = WORKTREES;
let isoLayoutEffect: Record<string, unknown> = {};
let platform: Record<string, unknown> = {};
let motion: typeof import("motion/react");
let client: typeof import("react-dom/client");
let popover: PopoverModule;
let root: Root | null = null;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  platform = { ...(await import(PLATFORM)) };
  await mock.module(PLATFORM, () => ({
    ...platform,
    getPlatformApi: async () => ({
      getThreadWorktreeStatus: async () => STATUS,
      listProjectWorktrees: async () => served,
      removeProjectWorktree: async (_projectId: string, input: { readonly path: string }) => {
        served = served.filter((entry) => entry.path !== input.path);
      },
    }),
  }));
  popover = await import("../../../src/components/home/WorktreeLocationPopover.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  served = WORKTREES;
  switchedBranches = [];
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(PLATFORM, () => platform);
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 30)));

const BRANCHES = ["main", "fix/composer-unified-checkout-and-branch-picker"].map((name) => ({
  name,
  isCurrent: name === "main",
  isDefault: name === "main",
  isWorktree: false,
}));
const { worktreePath: _worktreePath, ...LOCAL_BASE } = THREAD;
const LOCAL_THREAD: Thread = { ...LOCAL_BASE, runtime: "local", branch: "main", cwd: "/repo" };
let switchedBranches: string[] = [];

const control = (running: boolean, thread: Thread = THREAD): ThreadLocationControl => ({
  thread,
  running,
  busy: false,
  branches: BRANCHES,
  onBranchChange: (branch) => switchedBranches.push(branch),
  onMoveToWorktree: async () => true,
  onRestoreWorktree: async () => true,
  onAttachWorktree: async () => true,
  onSwitchToLocal: async () => true,
  setupFailure: null,
  onDismissSetupFailure: () => {},
});

const popup = () => {
  const found = document.querySelector<HTMLElement>("[aria-label='Thread location']");
  if (found === null) throw new Error("The location popover is not open.");
  return found;
};

const focusedName = () => {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return null;
  return active.getAttribute("aria-label") ?? active.textContent?.trim() ?? null;
};

const rowNamed = (label: string) => {
  const found = [...popup().querySelectorAll<HTMLButtonElement>("button")].find(
    (button) => button.textContent?.trim().startsWith(label) === true,
  );
  if (found === undefined) throw new Error(`No "${label}" row in the location popover.`);
  return found;
};

const press = async (key: string) => {
  const target = document.activeElement ?? document.body;
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  await act(async () => target.dispatchEvent(event));
  return event;
};

const openPopover = async (running = false, thread: Thread = THREAD) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () =>
    root?.render(<popover.WorktreeLocationPopover control={control(running, thread)} />),
  );
  const trigger = container.querySelector<HTMLButtonElement>("button[aria-label^='Location']");
  if (trigger === null) throw new Error("The location chip did not render.");
  await act(async () => trigger.click());
  await settle();
  return trigger;
};

describe("Location popover keyboard", () => {
  test("puts every row in the tab order, which WebKit needs to reach buttons by Tab", async () => {
    await openPopover();

    for (const label of MAIN_ROWS) expect(rowNamed(label).getAttribute("tabindex")).toBe("0");
  });

  test("moves focus across every row with the arrow keys, Home and End", async () => {
    await openPopover();
    await act(async () => rowNamed("Move to new worktree").focus());

    const visited: Array<string | null> = [];
    for (let step = 0; step < 4; step += 1) {
      const event = await press("ArrowDown");
      expect(event.defaultPrevented).toBe(true);
      visited.push(focusedName());
    }
    expect(visited).toEqual([...MAIN_ROWS.slice(1), MAIN_ROWS[0] ?? ""]);

    await press("ArrowUp");
    expect(focusedName()).toBe("Manage worktrees");
    await press("Home");
    expect(focusedName()).toBe("Move to new worktree");
    await press("End");
    expect(focusedName()).toBe("Manage worktrees");
  });

  test("skips rows that are disabled while a turn runs", async () => {
    await openPopover(true);
    await act(async () => rowNamed("Switch to local checkout").focus());

    await press("ArrowDown");
    expect(focusedName()).toBe("Manage worktrees");
    await press("ArrowDown");
    expect(focusedName()).toStartWith("Switch to local checkout");
  });

  test("moves focus into Manage worktrees, across its rows, and back to the row that opened it", async () => {
    await openPopover();
    await act(async () => rowNamed("Manage worktrees").click());
    await settle();

    expect(focusedName()).toBe("Back");
    await press("ArrowDown");
    expect(focusedName()).toBe("Remove worktree old-1a2b");
    await press("ArrowDown");
    expect(focusedName()).toBe("Remove worktree stale-3c4d");
    for (const button of popup().querySelectorAll("button")) {
      expect(button.getAttribute("tabindex")).toBe("0");
    }

    await act(async () => popup().querySelector<HTMLButtonElement>("[aria-label='Back']")?.click());
    await settle();
    expect(focusedName()).toBe("Manage worktrees");
  });

  test("keeps focus in Manage worktrees after a row is removed by keyboard", async () => {
    await openPopover();
    await act(async () => rowNamed("Manage worktrees").click());
    await settle();
    const remove = popup().querySelector<HTMLButtonElement>(
      "[aria-label='Remove worktree old-1a2b']",
    );
    if (remove === null) throw new Error("No remove button for old-1a2b.");

    await act(async () => remove.focus());
    await act(async () => remove.click());
    await act(async () => remove.click());
    await settle();
    expect(popup().querySelector("[aria-label='Remove worktree old-1a2b']")).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(popup().contains(document.activeElement)).toBe(true);
    await press("End");
    expect(focusedName()).toBe("Remove worktree stale-3c4d");
  });

  test("puts every control of the New worktree and Attach views in the tab order", async () => {
    await openPopover();
    const controlsWithoutTabindex = () =>
      [...popup().querySelectorAll("button, [role='switch']")]
        .filter((control) => control.getAttribute("tabindex") !== "0")
        .map((control) => control.outerHTML.slice(0, 80));

    await act(async () => rowNamed("Move to new worktree").click());
    await settle();
    expect(popup().querySelector("[role='switch']")).not.toBeNull();
    expect(controlsWithoutTabindex()).toEqual([]);

    await act(async () => popup().querySelector<HTMLButtonElement>("[aria-label='Back']")?.click());
    await act(async () => rowNamed("Attach existing worktree").click());
    await settle();
    expect(rowNamed("scuttle/old")).toBeDefined();
    expect(controlsWithoutTabindex()).toEqual([]);
  });

  test("keeps Home and End in the branch field instead of moving between rows", async () => {
    await openPopover();
    await act(async () => rowNamed("Move to new worktree").click());
    await settle();

    const input = popup().querySelector("input");
    expect(document.activeElement).toBe(input);
    const event = await press("Home");
    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(input);
  });

  test("closes on Escape and returns focus to the Location chip", async () => {
    const trigger = await openPopover();
    await act(async () => rowNamed("Attach existing worktree").focus());

    await press("Escape");
    await settle();
    expect(document.querySelector("[aria-label='Thread location']")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  test("a local thread switches branch from the same popover, with focus in the search", async () => {
    const trigger = await openPopover(false, LOCAL_THREAD);
    expect(trigger.getAttribute("aria-label")).toBe("Location: Local · main");
    expect(trigger.textContent).toBe("main");
    expect(rowNamed("Switch branch").getAttribute("tabindex")).toBe("0");

    await act(async () => rowNamed("Switch branch").click());
    await settle();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Search branches");

    const option = [...popup().querySelectorAll<HTMLElement>("[role='option']")].find(
      (item) => item.textContent?.startsWith("fix/composer") === true,
    );
    if (option === undefined) throw new Error("The branch list did not render.");
    await act(async () => option.click());
    await settle();
    expect(switchedBranches).toEqual(["fix/composer-unified-checkout-and-branch-picker"]);
  });

  test("a worktree thread has no branch row, since the worktree owns its branch", async () => {
    await openPopover();
    const labels = [...popup().querySelectorAll("button")].map((b) => b.textContent ?? "");
    expect(labels.some((label) => label.startsWith("Switch branch"))).toBe(false);
  });
});
