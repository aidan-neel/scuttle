import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import type { ThreadWorktreeStatus, WorktreeInfo } from "@scuttle/contracts";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { ThreadLocationControl } from "../../../src/components/home/useThreadLocationControls.ts";
import { evictThreadWorktreeStatus } from "../../../src/lib/worktreeResources.ts";
import {
  LOCAL_THREAD,
  makeControl,
  PATH,
  popupNamed,
  rowNamed,
  settle,
  statusFor,
  THREAD,
  WORKTREES,
} from "../../support/threadLocationFixtures.ts";

type PopoverModule = typeof import("../../../src/components/home/WorktreeLocationPopover.tsx");
type ListsModule = typeof import("../../../src/components/home/ThreadLocationLists.tsx");

const PLATFORM = Bun.resolveSync("../../../src/lib/platformEvents.ts", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/popover", import.meta.dir),
);

let served: ThreadWorktreeStatus = statusFor();
let listed: ReadonlyArray<WorktreeInfo> = WORKTREES;
let original: Record<string, unknown> = {};
let popover: PopoverModule;
let lists: ListsModule;
let isoLayoutEffect: Record<string, unknown> = {};
let client: typeof import("react-dom/client");
let root: Root | null = null;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  original = { ...(await import(PLATFORM)) };
  await mock.module(PLATFORM, () => ({
    ...original,
    getPlatformApi: async () => ({
      getThreadWorktreeStatus: async () => served,
      listProjectWorktrees: async () => listed,
      getWorktreeSettings: async () => ({
        worktreeRoot: "/wt",
        branchPrefix: "",
        startFromOrigin: true,
      }),
    }),
  }));
  popover = await import("../../../src/components/home/WorktreeLocationPopover.tsx");
  lists = await import("../../../src/components/home/ThreadLocationLists.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  evictThreadWorktreeStatus(THREAD.id);
  evictThreadWorktreeStatus(LOCAL_THREAD.id);
  served = statusFor();
  listed = WORKTREES;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(PLATFORM, () => original);
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const renderChip = async (overrides: Partial<ThreadLocationControl> = {}) => {
  const { control, log } = makeControl(overrides);
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<popover.WorktreeLocationPopover control={control} />));
  await settle();
  const trigger = container.querySelector<HTMLButtonElement>("button[aria-label^='Location']");
  if (trigger === null) throw new Error("The location chip did not render.");
  return { trigger, log };
};

const openPopup = async (trigger: HTMLButtonElement) => {
  await act(async () => trigger.click());
  await settle();
  return popupNamed("Thread location");
};

describe("location chip", () => {
  test("shows the worktree's branch in the sans UI font with a folder icon and no runtime prefix", async () => {
    const { trigger } = await renderChip();

    expect(trigger.getAttribute("aria-label")).toBe(`Location: ${THREAD.branch}, worktree`);
    expect(trigger.textContent).toBe(THREAD.branch);
    expect(trigger.querySelector(".font-mono")).toBeNull();
    expect(trigger.querySelector(".bg-warning")).toBeNull();
  });

  test("shows only the branch for a local checkout", async () => {
    served = statusFor({ attached: false, path: null });
    const { trigger } = await renderChip({ thread: LOCAL_THREAD });

    expect(trigger.getAttribute("aria-label")).toBe("Location: main, local checkout");
    expect(trigger.textContent).toBe("main");
  });

  test("adds an amber dot when the checkout has uncommitted changes", async () => {
    served = statusFor({ dirty: true, changedFileCount: 4 });
    const { trigger } = await renderChip();

    expect(trigger.getAttribute("aria-label")).toBe(
      `Location: ${THREAD.branch}, worktree, uncommitted changes`,
    );
    expect(trigger.querySelector(".bg-warning")).not.toBeNull();
  });

  test("swaps the icon for a warning when the worktree is missing on disk", async () => {
    served = statusFor({ exists: false });
    const { trigger } = await renderChip();

    expect(trigger.getAttribute("aria-label")).toBe(
      `Location: ${THREAD.branch}, worktree, worktree missing`,
    );
    expect(trigger.querySelector("svg.text-warning")).not.toBeNull();
    expect(trigger.querySelector(".bg-warning")).toBeNull();
  });

  test("shows a spinner while the location is changing", async () => {
    const { trigger } = await renderChip({ busy: true });

    expect(trigger.getAttribute("aria-label")).toBe(
      `Location: ${THREAD.branch}, worktree, updating`,
    );
    expect(trigger.querySelector("[aria-label='Updating location']")).not.toBeNull();
  });
});

describe("missing worktree", () => {
  test("keeps the thread's missing worktree listed with a Missing tag and recreates it", async () => {
    const errors = spyOn(console, "error");
    served = statusFor({ exists: false, restorable: true });
    listed = WORKTREES.filter((entry) => entry.path !== PATH);
    const { trigger, log } = await renderChip();
    const popup = await openPopup(trigger);

    const row = rowNamed(popup, "feature-abc123");
    expect(row.textContent).toContain("Missing");
    expect(row.getAttribute("aria-current")).toBeNull();
    expect(popup.querySelector("[aria-label='Recreate worktree']")).not.toBeNull();
    await act(async () => row.click());
    await settle();
    expect(log.calls).toEqual(["restore"]);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  test("disables a missing worktree the server can't recreate and still offers a new one", async () => {
    served = statusFor({ exists: false, restorable: false });
    const { trigger } = await renderChip();
    const popup = await openPopup(trigger);

    expect(rowNamed(popup, "feature-abc123").disabled).toBe(true);
    expect(popup.querySelector("[aria-label='Recreate worktree']")).toBeNull();
    const footer = [...popup.querySelectorAll("button")].find((button) =>
      button.textContent?.startsWith("New worktree…"),
    );
    expect(footer?.disabled).toBe(false);
  });
});

describe("worktreeMissing", () => {
  test("is true only for an attached worktree that is gone from disk", () => {
    const ready = (value: ThreadWorktreeStatus) => ({ kind: "ready", value }) as const;

    expect(lists.worktreeMissing(ready(statusFor({ exists: false })))).toBe(true);
    expect(lists.worktreeMissing(ready(statusFor()))).toBe(false);
    expect(lists.worktreeMissing(ready(statusFor({ exists: false, attached: false })))).toBe(false);
    expect(lists.worktreeMissing({ kind: "loading" })).toBe(false);
  });
});
