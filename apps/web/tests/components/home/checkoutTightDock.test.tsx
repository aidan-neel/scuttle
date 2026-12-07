import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { GitBranchInfo } from "@scuttle/contracts";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { NewThreadCheckoutState } from "../../../src/components/home/NewThreadCheckout.tsx";

type ClientModule = typeof import("react-dom/client");
type PickerModule = typeof import("../../../src/components/home/NewThreadCheckoutPicker.tsx");

const BRANCHES: ReadonlyArray<GitBranchInfo> = [
  "main",
  "feat/no-project-scratch",
  "chore/sync",
].map((name) => ({
  name,
  isCurrent: name === "main",
  isDefault: name === "main",
  isWorktree: false,
}));

const CHECKOUT: NewThreadCheckoutState = {
  mode: "new-worktree",
  setMode: () => undefined,
  worktrees: [],
  loadingWorktrees: false,
  worktree: null,
  setWorktreePath: () => undefined,
  fields: () => ({ runtime: "worktree", branch: "main" }),
};

let client: ClientModule;
let picker: PickerModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  picker = await import("../../../src/components/home/NewThreadCheckoutPicker.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const openPopover = async () => {
  const { NewThreadCheckoutPicker } = picker;
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () =>
    root?.render(
      <NewThreadCheckoutPicker
        checkout={CHECKOUT}
        branches={BRANCHES}
        branch="main"
        onBranchChange={() => undefined}
      />,
    ),
  );
  const trigger = document.querySelector<HTMLElement>('[aria-label^="Checkout:"]');
  await act(async () => trigger?.click());
  const popup = document.querySelector('[aria-label="Checkout and branch"]');
  if (popup === null) throw new Error("The checkout popover did not open.");

  return popup;
};

const classesOf = (element: Element | null | undefined) => [...(element?.classList ?? [])];

describe("checkout popover tight dock", () => {
  test("docks the mode tabs 4px under the list with no separator", async () => {
    const popup = await openPopover();
    const track = popup.querySelector('[role="radiogroup"][aria-label="Checkout"]');
    const dock = classesOf(track?.parentElement);

    expect(popup.querySelectorAll('[class*="border-t"]')).toHaveLength(0);
    expect(dock).toEqual(["px-1", "pb-1"]);
    expect(popup.querySelector(".p-1")?.contains(popup.querySelector("[role=listbox]"))).toBe(true);
  });

  test("nests its corners: 4px rows and track inside the 8px popover, 2px tab", async () => {
    const popup = await openPopover();
    const track = popup.querySelector('[role="radiogroup"][aria-label="Checkout"]');
    const tab = track?.querySelector('[role="radio"]');
    const row = popup.querySelector('[role="option"]');

    expect(classesOf(popup)).toContain("rounded-card");
    expect(classesOf(track)).toContain("[--segment-radius:0.25rem]");
    expect(classesOf(track)).toContain("rounded-(--segment-radius)");
    expect(classesOf(tab)).toContain("rounded-[calc(var(--segment-radius)-2px)]");
    expect(classesOf(row)).toContain("rounded-sm");
  });
});
