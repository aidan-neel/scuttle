import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { RemoveWorktreeInput, WorktreeInfo } from "@scuttle/contracts";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type ActionsModule = typeof import("../../../src/components/home/WorktreeRowActions.tsx");

const PLATFORM = Bun.resolveSync("../../../src/lib/platformEvents.ts", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);
const PROJECT_ID = "project-1";
const DIRTY_PATH = "/home/me/.scuttle/worktrees/repo/orphan-1a2b";
const CLEAN_PATH = "/home/me/.scuttle/worktrees/repo/clean-3c4d";

const WORKTREES: ReadonlyArray<WorktreeInfo> = [
  { path: "/repo", branch: "main", head: "abc1234def", isMain: true, isBare: false },
  {
    path: "/home/me/.scuttle/worktrees/repo/busy-5e6f",
    branch: "scuttle/busy",
    head: "abc1234def",
    isMain: false,
    isBare: false,
    isDirty: true,
    usedBy: ["Fix login"],
  },
  {
    path: DIRTY_PATH,
    branch: "scuttle/orphan",
    head: "abc1234def",
    isMain: false,
    isBare: false,
    isDirty: true,
  },
  { path: CLEAN_PATH, branch: "scuttle/clean", head: "abc1234def", isMain: false, isBare: false },
];

let removeCalls: Array<readonly [string, RemoveWorktreeInput]> = [];
let removeFailure: Error | null = null;
let isoLayoutEffect: Record<string, unknown> = {};
let platform: Record<string, unknown> = {};
let motion: typeof import("motion/react");
let client: typeof import("react-dom/client");
let actions: ActionsModule;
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
      removeProjectWorktree: async (projectId: string, input: RemoveWorktreeInput) => {
        removeCalls.push([projectId, input]);
        if (removeFailure !== null) throw removeFailure;
      },
    }),
  }));
  actions = await import("../../../src/components/home/WorktreeRowActions.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  removeCalls = [];
  removeFailure = null;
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

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

function ActionRows({
  onRemoved,
  onError,
}: {
  readonly onRemoved: () => void;
  readonly onError: (message: string | null) => void;
}) {
  return (
    <>
      {WORKTREES.map((entry) => (
        <div key={entry.path} data-worktree-row="">
          {entry.branch}
          <actions.RemoveWorktreeAction
            entry={entry}
            projectId={PROJECT_ID}
            currentPath={null}
            onRemoved={onRemoved}
            onError={onError}
          />
        </div>
      ))}
    </>
  );
}

const renderView = async () => {
  const removed = mock(() => undefined);
  const errors: Array<string | null> = [];
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () =>
    root?.render(<ActionRows onRemoved={removed} onError={(message) => errors.push(message)} />),
  );
  await settle();
  return { container, removed, errors };
};

const rowFor = (container: HTMLElement, label: string) => {
  const row = [...container.querySelectorAll<HTMLElement>("[data-worktree-row]")].find((el) =>
    el.textContent?.includes(label),
  );
  if (row === undefined) throw new Error(`Expected a worktree row for ${label}`);

  return row;
};

const buttonByText = (label: string) => {
  const found = [...document.querySelectorAll("button")].find((el) => el.textContent === label);
  if (found === undefined) throw new Error(`Expected a "${label}" button to be rendered`);

  return found;
};

const discardButton = (container: HTMLElement) => {
  const found = container.querySelector<HTMLButtonElement>(
    '[aria-label="Discard changes and remove worktree orphan-1a2b"]',
  );
  if (found === null) throw new Error("Expected a discard-and-remove button on the dirty row");

  return found;
};

const openDiscardDialog = async (container: HTMLElement) => {
  await act(async () => discardButton(container).click());
  await settle();
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
  if (dialog === null) throw new Error("Expected the discard confirmation dialog to open");

  return dialog;
};

describe("worktree row remove action", () => {
  test("offers a discard-and-remove action on a dirty worktree no thread uses", async () => {
    const { container } = await renderView();

    expect(discardButton(container).disabled).toBe(false);
    for (const guarded of ["main", "scuttle/busy"]) {
      expect(rowFor(container, guarded).querySelector("button")).toBeNull();
    }
  });

  test("opens a confirmation naming the branch and path with Cancel focused", async () => {
    const { container } = await renderView();
    const dialog = await openDiscardDialog(container);

    expect(dialog.textContent).toContain("scuttle/orphan");
    expect(dialog.textContent).toContain(DIRTY_PATH);
    expect(dialog.textContent).toContain("uncommitted changes");
    expect(document.activeElement?.textContent).toBe("Cancel");
    expect(removeCalls).toEqual([]);
  });

  test("cancelling the confirmation removes nothing", async () => {
    const { container, removed } = await renderView();
    await openDiscardDialog(container);

    await act(async () => buttonByText("Cancel").click());
    await settle();

    expect(removeCalls).toEqual([]);
    expect(removed).not.toHaveBeenCalled();
  });

  test("confirming removes the dirty worktree with force and refreshes the list", async () => {
    const { container, removed } = await renderView();
    await openDiscardDialog(container);

    await act(async () => buttonByText("Discard & remove").click());
    await settle();

    expect(removeCalls).toEqual([[PROJECT_ID, { path: DIRTY_PATH, force: true }]]);
    expect(removed).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  test("a failed forced remove reports the server's reason", async () => {
    removeFailure = new Error('Worktree is used by thread "Late claim".');
    const { container, removed, errors } = await renderView();
    await openDiscardDialog(container);

    await act(async () => buttonByText("Discard & remove").click());
    await settle();

    expect(removed).not.toHaveBeenCalled();
    expect(errors).toEqual([null, 'Worktree is used by thread "Late claim".']);
  });

  test("a clean worktree still removes without force after the inline confirm", async () => {
    const { container, removed } = await renderView();
    const remove = container.querySelector<HTMLButtonElement>(
      '[aria-label="Remove worktree clean-3c4d"]',
    );
    if (remove === null) throw new Error("Expected a remove button on the clean row");

    await act(async () => remove.click());
    expect(removeCalls).toEqual([]);
    expect(remove.getAttribute("aria-label")).toBe("Confirm removing worktree clean-3c4d");
    await act(async () => remove.click());
    await settle();

    expect(removeCalls).toEqual([[PROJECT_ID, { path: CLEAN_PATH }]]);
    expect(removed).toHaveBeenCalledTimes(1);
  });
});
