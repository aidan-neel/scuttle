import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { Thread, ThreadWorktreeStatus, WorktreeInfo } from "@scuttle/contracts";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { ThreadLocationControl } from "../../../src/components/home/useThreadLocationControls.ts";
import { ComposerEditorContext } from "../../../src/lib/composerFocus.ts";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import {
  filterOf,
  LOCAL_THREAD,
  makeControl,
  popupNamed,
  press,
  radioNamed,
  rowNamed,
  settle,
  statusFor,
  THREAD,
  typeInto,
  WORKTREES,
} from "../../support/threadLocationFixtures.ts";

type PopoverModule = typeof import("../../../src/components/home/WorktreeLocationPopover.tsx");

const PLATFORM = Bun.resolveSync("../../../src/lib/platformEvents.ts", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/popover", import.meta.dir),
);

let served: ReadonlyArray<WorktreeInfo> = WORKTREES;
let status: ThreadWorktreeStatus = statusFor();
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
      getThreadWorktreeStatus: async () => status,
      listProjectWorktrees: async () => served,
      removeProjectWorktree: async (_projectId: string, input: { readonly path: string }) => {
        served = served.filter((entry) => entry.path !== input.path);
      },
      getWorktreeSettings: async () => ({
        worktreeRoot: "/home/me/.scuttle/worktrees",
        branchPrefix: "scuttle/",
        startFromOrigin: true,
      }),
    }),
  }));
  popover = await import("../../../src/components/home/WorktreeLocationPopover.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  served = WORKTREES;
  status = statusFor();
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

const popup = () => popupNamed("Thread location");

const openPopover = async (overrides: Partial<ThreadLocationControl> = {}) => {
  const { control, log } = makeControl(overrides);
  const composer = document.createElement("textarea");
  const container = document.createElement("div");
  container.setAttribute("data-composer", "");
  document.body.append(container);
  container.append(composer);
  const mount = document.createElement("div");
  container.append(mount);
  root = client.createRoot(mount);
  const editor = { element: { current: composer }, focus: () => composer.focus() };
  await act(async () =>
    root?.render(
      <ComposerEditorContext value={editor}>
        <popover.WorktreeLocationPopover control={control} />
      </ComposerEditorContext>,
    ),
  );
  const trigger = container.querySelector<HTMLButtonElement>("button[aria-label^='Location']");
  if (trigger === null) throw new Error("The location chip did not render.");
  await act(async () => trigger.click());
  await settle();
  return { trigger, log, composer };
};

const localThread = (thread: Thread = LOCAL_THREAD) => ({ thread });

const pointerClick = (target: HTMLElement) => {
  const pointer = { bubbles: true, cancelable: true, pointerType: "mouse", button: 0 };
  target.dispatchEvent(new PointerEvent("pointerdown", pointer));
  target.dispatchEvent(new MouseEvent("mousedown", { ...pointer, detail: 1 }));
  target.dispatchEvent(new PointerEvent("pointerup", pointer));
  target.dispatchEvent(new MouseEvent("mouseup", { ...pointer, detail: 1 }));
  target.dispatchEvent(new MouseEvent("click", { ...pointer, detail: 1 }));
};

const focusedText = () => {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return null;
  return active.getAttribute("aria-label") ?? active.textContent?.trim() ?? null;
};

describe("Location popover: Local | Worktree switcher", () => {
  test("opens on the thread's own tab with focus in the filter", async () => {
    await openPopover();

    expect(radioNamed(popup(), "Worktree").getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(filterOf(popup()));
    expect(filterOf(popup()).placeholder).toBe("Filter worktrees and branches");
  });

  test("counts linked worktrees on the Worktree tab and switches to Local", async () => {
    await openPopover();
    expect(radioNamed(popup(), "Worktree").textContent).toBe("Worktree3");

    await act(async () => radioNamed(popup(), "Local").click());
    await settle();
    expect(radioNamed(popup(), "Local").getAttribute("aria-checked")).toBe("true");
    expect(rowNamed(popup(), "Move this thread to the local checkout")).toBeDefined();
    expect(popup().textContent).not.toContain("Start a worktree from");
  });

  test("an in-use worktree names the threads holding it", async () => {
    await openPopover();

    const tag = [...popup().querySelectorAll("span[title]")].find(
      (span) => span.textContent === "2 threads",
    );
    expect(tag?.getAttribute("title")).toBe("Used by “Fix login”, “Polish sidebar”");
  });

  test("Clear filter empties the query and focuses the field", async () => {
    await openPopover();
    await typeInto(filterOf(popup()), "stale");
    radioNamed(popup(), "Local").focus();
    const clear = popup().querySelector<HTMLButtonElement>("[aria-label='Clear filter']");
    if (clear === null) throw new Error("The filter has no clear button.");

    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    clear.dispatchEvent(down);
    await act(async () => clear.click());
    expect(down.defaultPrevented).toBe(true);
    expect(filterOf(popup()).value).toBe("");
    expect(document.activeElement).toBe(filterOf(popup()));
  });

  test("lists worktrees with their branch, status tags and a check on the current one", async () => {
    await openPopover();
    const current = rowNamed(popup(), "feature-abc123");
    const shared = rowNamed(popup(), "old-1a2b");
    const dirty = rowNamed(popup(), "stale-3c4d");

    expect(current.getAttribute("aria-current")).toBe("true");
    expect(current.textContent).toContain(THREAD.branch);
    expect(shared.textContent).toContain("2 threads");
    expect(dirty.textContent).toContain("Uncommitted");
    expect(popup().textContent).toContain("Start a worktree from");
  });

  test("picking another worktree by pointer attaches it and returns focus to the composer", async () => {
    const { log, composer } = await openPopover();

    await act(async () => pointerClick(rowNamed(popup(), "stale-3c4d")));
    await settle();
    expect(log.attached).toEqual(["/repo/worktrees/stale-3c4d"]);
    expect(document.querySelector("[aria-label='Thread location']")).toBeNull();
    expect(document.activeElement).toBe(composer);
  });
});

describe("Location popover: optimistic close", () => {
  test("picking a worktree closes the popover before the server answers", async () => {
    const attach = Promise.withResolvers<boolean>();
    const { log, composer } = await openPopover({
      onAttachWorktree: (worktree) => {
        log.attached.push(worktree.path);
        return attach.promise;
      },
    });

    await act(async () => pointerClick(rowNamed(popup(), "stale-3c4d")));
    await settle();
    expect(log.attached).toEqual(["/repo/worktrees/stale-3c4d"]);
    expect(document.querySelector("[aria-label='Thread location']")).toBeNull();
    expect(document.activeElement).toBe(composer);

    attach.resolve(true);
  });

  test("moving back to the local checkout closes the popover before the server answers", async () => {
    const local = Promise.withResolvers<boolean>();
    let asked = false;
    await openPopover({
      onSwitchToLocal: () => {
        asked = true;
        return local.promise;
      },
    });
    await act(async () => radioNamed(popup(), "Local").click());
    await settle();

    await act(async () =>
      pointerClick(rowNamed(popup(), "Move this thread to the local checkout")),
    );
    await settle();
    expect(asked).toBe(true);
    expect(document.querySelector("[aria-label='Thread location']")).toBeNull();

    local.resolve(true);
  });
});

describe("Location popover: inline filter", () => {
  test("holds the list height while typing so the popup does not morph per keystroke", async () => {
    await openPopover();
    const list = popup().querySelector<HTMLElement>("[class*='overflow-y-auto']");

    await typeInto(filterOf(popup()), "st");
    expect(list?.style.minHeight).not.toBe("");

    await typeInto(filterOf(popup()), "");
    expect(list?.style.minHeight).toBe("");
  });

  test("narrows worktrees and branches as you type", async () => {
    await openPopover();
    await typeInto(filterOf(popup()), "stale");

    const rows = [...popup().querySelectorAll("button[data-row-main]")].map((row) =>
      row.textContent?.trim(),
    );
    expect(rows[0]).toStartWith("stale-3c4d");
    expect(popup().textContent).not.toContain("old-1a2b");
    expect(popup().textContent).not.toContain("Start a worktree from");
  });

  test("offers Create worktree for a new name and creates it from the base", async () => {
    const { log } = await openPopover();
    await typeInto(filterOf(popup()), "perf/sidebar-scroll");

    const create = rowNamed(popup(), "Create worktree perf/sidebar-scroll from main");
    expect(create.textContent).toContain("from main");
    await press("Enter");
    await settle();
    expect(log.moves).toEqual([{ branch: "perf/sidebar-scroll", startFromOrigin: true }]);
  });

  test("shows no create row when the query names an existing branch exactly", async () => {
    await openPopover();
    await typeInto(filterOf(popup()), "main");

    expect(popup().textContent).not.toContain("Create worktree");
  });
});

describe("Location popover: keyboard", () => {
  test("moves from the filter into the rows with the arrow keys, Home and End", async () => {
    await openPopover();

    await press("ArrowDown");
    expect(focusedText()).toStartWith("feature-abc123");
    await press("ArrowDown");
    expect(focusedText()).toStartWith("old-1a2b");
    await press("End");
    expect(focusedText()).toStartWith("New worktree…");
    await press("Home");
    expect(focusedText()).toStartWith("feature-abc123");
  });

  test("slash returns focus to the filter from a row", async () => {
    await openPopover();
    await press("ArrowDown");

    const event = await press("/");
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(filterOf(popup()));
  });

  test("puts every row in the tab order, which WebKit needs to reach buttons by Tab", async () => {
    await openPopover();

    for (const row of popup().querySelectorAll("button[data-row-main], button[data-roving-item]")) {
      expect(row.getAttribute("tabindex")).toBe("0");
    }
  });

  test("keeps focus in the popover after removing a worktree by keyboard", async () => {
    served = [
      ...WORKTREES,
      {
        path: "/repo/worktrees/done-9f9f",
        branch: "scuttle/done",
        head: "abc",
        isMain: false,
        isBare: false,
      },
    ];
    await openPopover();
    const remove = popup().querySelector<HTMLButtonElement>(
      "[aria-label='Remove worktree done-9f9f']",
    );
    if (remove === null) throw new Error("No remove action on the clean worktree.");

    await act(async () => remove.focus());
    await act(async () => remove.click());
    await act(async () => remove.click());
    await settle();
    expect(popup().textContent).not.toContain("done-9f9f");
    expect(document.activeElement).toBe(filterOf(popup()));
  });

  test("closes on Escape and returns focus to its trigger", async () => {
    const { trigger } = await openPopover();

    await press("Escape");
    await settle();
    expect(document.querySelector("[aria-label='Thread location']")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  test("a keyboard pick returns focus to its trigger", async () => {
    const { log, trigger } = await openPopover();
    await typeInto(filterOf(popup()), "stale");

    await press("Enter");
    await settle();
    expect(log.attached).toEqual(["/repo/worktrees/stale-3c4d"]);
    expect(document.activeElement).toBe(trigger);
  });

  test("a pointer pick in the form's base branch list keeps focus in the popover", async () => {
    await openPopover();
    await press("n", { altKey: true, code: "KeyN" });
    await settle();
    const base = popup().querySelector<HTMLButtonElement>("button[aria-label^='Base branch']");
    if (base === null) throw new Error("The form has no base branch picker.");

    await act(async () => pointerClick(base));
    await settle();
    const option = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find(
      (item) => item.textContent?.includes("scuttle/old"),
    );
    if (option === undefined) throw new Error("The base branch list has no options.");
    await act(async () => pointerClick(option));
    await settle();
    expect(base.getAttribute("aria-label")).toContain("scuttle/old");
    expect(popup().contains(document.activeElement)).toBe(true);
  });
});

describe("Location popover: in-place New worktree form", () => {
  test("Alt+N opens the form in place on the web, keeping the tabs, and Escape returns to the list", async () => {
    await openPopover();

    await press("n", { code: "KeyN", altKey: true });
    await settle();
    const form = popup().querySelector<HTMLFormElement>("form[aria-label='New worktree']");
    expect(form).not.toBeNull();
    expect(popup().querySelector("[role='radiogroup']")).not.toBeNull();
    expect(popup().querySelector("input[data-location-filter]")).toBeNull();
    expect(document.activeElement?.closest("form")).toBe(form);
    expect(popup().textContent).toContain("/home/me/.scuttle/worktrees/repo/feature-…");

    await press("Escape");
    expect(document.activeElement).toBe(filterOf(popup()));
    await settle();
    expect(document.querySelector("[aria-label='Thread location']")).not.toBeNull();
    expect(popup().querySelector("form")).toBeNull();
    expect(document.activeElement).toBe(filterOf(popup()));
  });

  test("a branch row opens the form from that base and submits a clean start", async () => {
    const { log } = await openPopover();

    await act(async () => rowNamed(popup(), "fix/composer-unified").click());
    await settle();
    const base = popup().querySelector("[aria-label^='Base branch:']");
    expect(base?.getAttribute("aria-label")).toBe(
      "Base branch: fix/composer-unified-checkout-and-branch-picker",
    );

    const name = popup().querySelector<HTMLInputElement>("form input");
    if (name === null) throw new Error("The form has no branch field.");
    await typeInto(name, "perf/sidebar-scroll");
    expect(popup().textContent).toContain("/home/me/.scuttle/worktrees/repo/perf-sidebar-scroll-…");
    const submit = [...popup().querySelectorAll("button")].find(
      (button) => button.textContent === "Create worktree",
    );
    await act(async () => submit?.click());
    await settle();
    expect(log.moves).toEqual([
      {
        branch: "perf/sidebar-scroll",
        baseRef: "origin/fix/composer-unified-checkout-and-branch-picker",
        startFromOrigin: false,
      },
    ]);
  });

  test("offers to bring a local thread's uncommitted changes, on by default", async () => {
    status = statusFor({ attached: false, path: null, dirty: true, changedFileCount: 4 });
    const { log } = await openPopover(localThread());
    await press("n", { code: "KeyN", altKey: true });
    await settle();

    const bring = popup().querySelector("[aria-label='Bring 4 uncommitted changes']");
    expect(bring?.getAttribute("aria-checked")).toBe("true");
    expect(popup().querySelector("[aria-label^='Start from origin']")).toBeNull();
    const submit = [...popup().querySelectorAll("button")].find(
      (button) => button.textContent === "Create worktree",
    );
    await act(async () => submit?.click());
    await settle();
    expect(log.moves).toEqual([{ startFromOrigin: false }]);
  });
});

describe("Location popover: Local tab", () => {
  test("disables a branch checked out in another worktree and names that worktree", async () => {
    const { log } = await openPopover(localThread());
    expect(radioNamed(popup(), "Local").getAttribute("aria-checked")).toBe("true");

    const held = rowNamed(popup(), "scuttle/old");
    expect(held.disabled).toBe(true);
    expect(held.textContent).toContain("Checked out in old-1a2b");
    expect(held.getAttribute("aria-label")).toBe("scuttle/old, checked out in old-1a2b");

    await act(async () => rowNamed(popup(), "fix/composer-unified").click());
    await settle();
    expect(log.branches).toEqual(["fix/composer-unified-checkout-and-branch-picker"]);
  });

  test("shows the local checkout's branch and its uncommitted count", async () => {
    status = statusFor({ attached: false, path: null, dirty: true, changedFileCount: 2 });
    await openPopover(localThread());

    expect(popup().textContent).toContain("Local checkout main2 uncommitted");
    expect(rowNamed(popup(), "main").getAttribute("aria-current")).toBe("true");
  });
});
