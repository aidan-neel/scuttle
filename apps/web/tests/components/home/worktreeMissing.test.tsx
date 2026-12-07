import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import type { Thread, ThreadWorktreeStatus } from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import type { ThreadLocationControl } from "../../../src/components/home/useThreadLocationControls.ts";

type PopoverModule = typeof import("../../../src/components/home/WorktreeLocationPopover.tsx");
type MainModule = typeof import("../../../src/components/home/WorktreeLocationMain.tsx");

const PATH = "/repo/worktrees/feature-abc123";
const PLATFORM = Bun.resolveSync("../../../src/lib/platformEvents.ts", import.meta.dir);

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

const statusFor = (exists: boolean, restorable = false): ThreadWorktreeStatus => ({
  attached: true,
  path: PATH,
  exists,
  branch: THREAD.branch,
  projectRoot: "/repo",
  startFromOriginDefault: true,
  dirty: false,
  ownedByThread: true,
  changedFileCount: 0,
  changedFiles: [],
  cwd: PATH,
  movesAtNextTurn: false,
  restorable,
});

let served: ThreadWorktreeStatus = statusFor(true);
let original: Record<string, unknown> = {};
let popover: PopoverModule;
let main: MainModule;
let client: typeof import("react-dom/client");
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  original = { ...(await import(PLATFORM)) };
  await mock.module(PLATFORM, () => ({
    ...original,
    getPlatformApi: async () => ({ getThreadWorktreeStatus: async () => served }),
  }));
  popover = await import("../../../src/components/home/WorktreeLocationPopover.tsx");
  main = await import("../../../src/components/home/WorktreeLocationMain.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(PLATFORM, () => original);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const makeControl = () => {
  const switched: string[] = [];
  const control: ThreadLocationControl = {
    thread: THREAD,
    running: false,
    busy: false,
    branches: [],
    onBranchChange: () => {},
    onMoveToWorktree: async () => true,
    onRestoreWorktree: async () => true,
    onAttachWorktree: async () => true,
    onSwitchToLocal: async () => {
      switched.push("local");
      return true;
    },
    setupFailure: null,
    onDismissSetupFailure: () => {},
  };
  return { control, switched };
};

const mount = async (node: ReactNode) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(node));
  return container;
};

const renderChip = async (exists: boolean) => {
  served = statusFor(exists);
  const container = await mount(
    <popover.WorktreeLocationPopover control={makeControl().control} />,
  );
  const trigger = container.querySelector<HTMLButtonElement>("button[aria-label^='Location']");
  if (trigger === null) throw new Error("The location chip did not render.");
  return trigger;
};

const renderMain = async (exists: boolean, restorable = false) => {
  const { control, switched } = makeControl();
  const opened: string[] = [];
  const container = await mount(
    <main.LocationMainView
      control={control}
      status={{ kind: "ready", value: statusFor(exists, restorable) }}
      onOpenView={(view) => opened.push(view)}
      onSwitchToLocal={() => void control.onSwitchToLocal()}
      onRecreateWorktree={() => opened.push("recreate")}
    />,
  );
  const buttonNamed = (label: string) => {
    const match = [...container.querySelectorAll("button")].find((b) =>
      b.textContent?.startsWith(label),
    );
    if (match === undefined) throw new Error(`No "${label}" button in the location menu.`);
    return match;
  };
  return { container, buttonNamed, opened, switched };
};

describe("WorktreeLocationPopover chip", () => {
  test("shows a green dot and the branch when the worktree exists", async () => {
    const trigger = await renderChip(true);

    expect(trigger.getAttribute("aria-label")).toBe(`Location: Worktree · ${THREAD.branch}`);
    expect(trigger.querySelector(".bg-success")).not.toBeNull();
    expect(trigger.querySelector(".bg-warning")).toBeNull();
  });

  test("marks the chip with a warning when the worktree is missing on disk", async () => {
    const trigger = await renderChip(false);

    expect(trigger.getAttribute("aria-label")).toBe(
      `Location: Worktree missing · ${THREAD.branch}`,
    );
    expect(trigger.querySelector(".bg-warning")).not.toBeNull();
    expect(trigger.querySelector(".bg-success")).toBeNull();
  });
});

describe("LocationMainView", () => {
  test("offers to recreate a missing worktree when the server says it can", async () => {
    const errors = spyOn(console, "error");
    const { container, buttonNamed, opened, switched } = await renderMain(false, true);

    expect(container.querySelector("[role='alert']")?.textContent).toBe(
      "Worktree missing — recreate it on its branch, or switch to local.",
    );
    expect(container.textContent).toContain("Missing");
    expect(buttonNamed("Recreate worktree").textContent).toContain(THREAD.branch);
    await act(async () => buttonNamed("Recreate worktree").click());
    await act(async () => buttonNamed("Move to new worktree").click());
    await act(async () => buttonNamed("Attach existing worktree").click());
    await act(async () => buttonNamed("Switch to local checkout").click());
    expect(opened).toEqual(["recreate", "new", "attach"]);
    expect(switched).toEqual(["local"]);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  test("points a missing worktree that can't be recreated to a new worktree or local", async () => {
    const { container } = await renderMain(false, false);

    expect(container.querySelector("[role='alert']")?.textContent).toBe(
      "Worktree missing — move to a new worktree or switch to local.",
    );
    expect(container.textContent).not.toContain("Recreate worktree");
    expect(container.textContent).toContain("Move to new worktree");
  });

  test("shows no missing notice when the worktree exists", async () => {
    const { container } = await renderMain(true);

    expect(container.querySelector("[role='alert']")).toBeNull();
    expect(container.textContent).not.toContain("Missing");
    expect(container.textContent).not.toContain("Recreate worktree");
  });
});

describe("worktreeMissing", () => {
  test("is true only for an attached worktree that is gone from disk", () => {
    const ready = (value: ThreadWorktreeStatus) => ({ kind: "ready", value }) as const;

    expect(main.worktreeMissing(ready(statusFor(false)))).toBe(true);
    expect(main.worktreeMissing(ready(statusFor(true)))).toBe(false);
    expect(main.worktreeMissing(ready({ ...statusFor(false), attached: false }))).toBe(false);
    expect(main.worktreeMissing({ kind: "loading" })).toBe(false);
  });
});
