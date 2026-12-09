import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { GitBranchInfo, WorktreeInfo } from "@scuttle/contracts";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type {
  CheckoutChoice,
  NewThreadCheckoutState,
} from "../../../src/components/home/NewThreadCheckout.tsx";
import { checkoutState } from "../../support/checkoutFixtures.ts";
import {
  BRANCHES,
  filterOf,
  popupNamed,
  press,
  radioNamed,
  rowNamed,
  settle,
  typeInto,
  WORKTREES,
} from "../../support/threadLocationFixtures.ts";

type PickerModule = typeof import("../../../src/components/home/NewThreadCheckoutPicker.tsx");

const PLATFORM = Bun.resolveSync("../../../src/lib/platformEvents.ts", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/popover", import.meta.dir),
);
const LINKED: ReadonlyArray<WorktreeInfo> = WORKTREES.filter((entry) => !entry.isMain);

let platform: Record<string, unknown> = {};
let isoLayoutEffect: Record<string, unknown> = {};
let client: typeof import("react-dom/client");
let picker: PickerModule;
let root: Root | null = null;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  platform = { ...(await import(PLATFORM)) };
  await mock.module(PLATFORM, () => ({
    ...platform,
    getPlatformApi: async () => ({
      getWorktreeSettings: async () => ({
        worktreeRoot: "/wt",
        branchPrefix: "",
        startFromOrigin: false,
      }),
    }),
  }));
  picker = await import("../../../src/components/home/NewThreadCheckoutPicker.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(PLATFORM, () => platform);
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const openPopover = async (
  overrides: Partial<NewThreadCheckoutState> = {},
  extra: {
    readonly branches?: ReadonlyArray<GitBranchInfo>;
    readonly onWarmBranches?: () => void;
  } = {},
) => {
  const chosen: CheckoutChoice[] = [];
  const bases: string[] = [];
  const checkout = checkoutState({
    worktrees: LINKED,
    choose: (next) => chosen.push(next),
    ...overrides,
  });
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () =>
    root?.render(
      <picker.NewThreadCheckoutPicker
        checkout={checkout}
        branches={extra.branches ?? BRANCHES}
        branch="main"
        onBranchChange={(base) => bases.push(base)}
        projectId="project-1"
        projectPath="/code/repo"
        {...(extra.onWarmBranches === undefined ? {} : { onWarmBranches: extra.onWarmBranches })}
      />,
    ),
  );
  const trigger = document.querySelector<HTMLElement>('[aria-label^="Checkout:"]');
  await act(async () => trigger?.click());
  await settle();
  return { popup: popupNamed("Checkout and branch"), chosen, bases };
};

const classesOf = (element: Element | null | undefined) => [...(element?.classList ?? [])];

describe("location switcher nested corners", () => {
  test("rounds the popup like the composer with 4px padding and 8px rows", async () => {
    const { popup } = await openPopover();

    expect(classesOf(popup)).toEqual(expect.arrayContaining(["rounded-composer", "p-1"]));
    expect(classesOf(rowNamed(popup, "main").parentElement)).toContain("rounded-row");
  });

  test("insets the segmented track and the filter 6px with 6px corners and a 4px thumb", async () => {
    const { popup } = await openPopover();
    const track = popup.querySelector('[role="radiogroup"][aria-label="Location"]');
    const field = filterOf(popup).parentElement;

    expect(classesOf(track?.parentElement)).toEqual(["p-0.5"]);
    expect(classesOf(track)).toContain("rounded-(--segment-radius)");
    expect(classesOf(track)).toContain("[--segment-radius:var(--radius-control)]");
    expect(classesOf(radioNamed(popup, "Local"))).toContain(
      "rounded-[calc(var(--segment-radius)-2px)]",
    );
    expect(classesOf(field)).toContain("rounded-control");
    expect(classesOf(field?.parentElement)).toContain("px-0.5");
  });

  test("separates the sticky footer with one hairline", async () => {
    const { popup } = await openPopover();

    expect(popup.querySelectorAll('[class*="border-t"]')).toHaveLength(1);
    expect(classesOf(popup.querySelector('[class*="border-t"]'))).toContain("border-line");
  });
});

describe("new-thread checkout picker", () => {
  test("opens on Worktree with existing worktrees and bases to start from", async () => {
    const { popup } = await openPopover();

    expect(radioNamed(popup, "Worktree").textContent).toBe("Worktree3");
    expect(rowNamed(popup, "main").getAttribute("aria-current")).toBe("true");
    expect(rowNamed(popup, "stale-3c4d").textContent).toContain("Uncommitted");
  });

  test("picks an existing worktree", async () => {
    const { popup, chosen } = await openPopover();

    await act(async () => rowNamed(popup, "old-1a2b").click());
    expect(chosen).toEqual([{ kind: "existing-worktree", path: "/repo/worktrees/old-1a2b" }]);
  });

  test("a typed name becomes a new worktree branch from the current base", async () => {
    const { popup, chosen, bases } = await openPopover();
    await typeInto(filterOf(popup), "perf/sidebar-scroll");

    await press("Enter");
    expect(chosen).toEqual([
      { kind: "new-worktree", name: "perf/sidebar-scroll", startFromOrigin: null },
    ]);
    expect(bases).toEqual(["main"]);
  });

  test("the Local tab disables a branch checked out in a worktree", async () => {
    const { popup, chosen, bases } = await openPopover();
    await act(async () => radioNamed(popup, "Local").click());
    await settle();

    const held = rowNamed(popup, "scuttle/old");
    expect(held.disabled).toBe(true);
    expect(held.textContent).toContain("Checked out in old-1a2b");
    await act(async () => rowNamed(popup, "fix/composer-unified").click());
    expect(bases).toEqual(["fix/composer-unified-checkout-and-branch-picker"]);
    expect(chosen).toEqual([{ kind: "local" }]);
  });

  test("the in-place form sets a named worktree, its base and the origin choice", async () => {
    const { popup, chosen, bases } = await openPopover();
    const footer = [...popup.querySelectorAll("button")].find((button) =>
      button.textContent?.startsWith("New worktree…"),
    );
    await act(async () => footer?.click());
    await settle();

    const name = popup.querySelector<HTMLInputElement>("form input");
    if (name === null) throw new Error("The form has no branch field.");
    expect(document.activeElement).toBe(name);
    await typeInto(name, "perf/sidebar-scroll");
    expect(popup.textContent).toContain("/wt/repo/perf-sidebar-scroll-…");
    expect(
      popup.querySelector("[aria-label='Start from origin/main']")?.getAttribute("aria-checked"),
    ).toBe("false");
    await act(async () => name.form?.requestSubmit());
    expect(chosen.at(-1)).toEqual({
      kind: "new-worktree",
      name: "perf/sidebar-scroll",
      startFromOrigin: false,
    });
    expect(bases.at(-1)).toBe("main");
  });
});

describe("checkout picker speed", () => {
  test("opening refreshes worktrees in place instead of invalidating the cached list", async () => {
    const calls: string[] = [];
    await openPopover({
      refreshWorktrees: () => calls.push("refresh"),
      reloadWorktrees: () => calls.push("reload"),
    });

    expect(calls).toEqual(["refresh"]);
  });

  test("hovering the chip warms branches before the click", async () => {
    let warmed = 0;
    const container = document.createElement("div");
    document.body.append(container);
    root = client.createRoot(container);
    await act(async () =>
      root?.render(
        <picker.NewThreadCheckoutPicker
          checkout={checkoutState({ worktrees: LINKED })}
          branches={BRANCHES}
          branch="main"
          onBranchChange={() => undefined}
          projectId="project-1"
          projectPath="/code/repo"
          onWarmBranches={() => {
            warmed += 1;
          }}
        />,
      ),
    );
    const trigger = document.querySelector<HTMLElement>('[aria-label^="Checkout:"]');
    await act(async () =>
      trigger?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true })),
    );
    await act(async () => trigger?.dispatchEvent(new FocusEvent("focusin", { bubbles: true })));

    expect(warmed).toBeGreaterThan(0);
  });

  test("caps a long branch list and says how many more are hidden", async () => {
    const many = Array.from({ length: 130 }, (_, index): GitBranchInfo => ({
      name: `topic/${index}`,
      isCurrent: false,
      isDefault: false,
      isWorktree: false,
    }));
    const { popup } = await openPopover({}, { branches: many });

    expect(popup.querySelectorAll("button[data-row-main]").length).toBeLessThan(110);
    expect(popup.textContent).toContain("30 more — keep typing to filter");
  });
});
