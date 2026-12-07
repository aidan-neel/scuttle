import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { Thread, ThreadWorktreeStatus } from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { DeleteThreadOptions } from "../../../src/components/shell/DeleteThreadDialog.tsx";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type DialogModule = typeof import("../../../src/components/shell/DeleteThreadDialog.tsx");

const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);
const PLATFORM = Bun.resolveSync("../../../src/lib/platformEvents.ts", import.meta.dir);
const PATH = "/repo/worktrees/feature-abc123";

const WORKTREE_THREAD: Thread = {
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

const { worktreePath: _worktreePath, ...WORKTREE_FIELDS } = WORKTREE_THREAD;
const LOCAL_THREAD: Thread = { ...WORKTREE_FIELDS, runtime: "local", cwd: "/repo" };

const statusWith = (changedFiles: ReadonlyArray<string>): ThreadWorktreeStatus => ({
  attached: true,
  path: PATH,
  exists: true,
  branch: WORKTREE_THREAD.branch,
  projectRoot: "/repo",
  startFromOriginDefault: true,
  dirty: changedFiles.length > 0,
  ownedByThread: true,
  changedFileCount: changedFiles.length,
  changedFiles: [...changedFiles],
  cwd: PATH,
  movesAtNextTurn: false,
  restorable: false,
});

let served: ThreadWorktreeStatus = statusWith([]);
const statusRequests: string[] = [];
let isoLayoutEffect: Record<string, unknown>;
let platform: Record<string, unknown>;
let motion: typeof import("motion/react");
let client: typeof import("react-dom/client");
let DeleteThreadDialog: DialogModule["DeleteThreadDialog"];
let root: Root | null = null;

beforeAll(async () => {
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  platform = { ...(await import(PLATFORM)) };
  await mock.module(PLATFORM, () => ({
    ...platform,
    getPlatformApi: async () => ({
      getThreadWorktreeStatus: async (threadId: string) => {
        statusRequests.push(threadId);
        return served;
      },
    }),
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
  ({ DeleteThreadDialog } = await import("../../../src/components/shell/DeleteThreadDialog.tsx"));
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  statusRequests.length = 0;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  await mock.module(PLATFORM, () => platform);
  motion.MotionGlobalConfig.skipAnimations = false;
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 50)));

const renderDialog = async (thread: Thread, status: ThreadWorktreeStatus = statusWith([])) => {
  served = status;
  const deletes: DeleteThreadOptions[] = [];
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () =>
    root?.render(
      <DeleteThreadDialog
        thread={thread}
        open
        onOpenChange={() => undefined}
        onDelete={async (_thread, options) => {
          deletes.push(options);
        }}
      />,
    ),
  );
  await settle();

  return deletes;
};

const dialogText = () => document.querySelector("[role=dialog]")?.textContent ?? "";

const button = (label: string) => {
  const found = [...document.querySelectorAll("button")].find((el) => el.textContent === label);
  if (found === undefined) throw new Error(`Expected a "${label}" button to be rendered`);

  return found;
};

const discardSwitch = () => {
  const found = document.querySelector(
    '[role=switch][aria-label="Also discard uncommitted changes and remove worktree"]',
  );
  if (!(found instanceof HTMLElement)) throw new Error("Expected the discard switch");

  return found;
};

describe("DeleteThreadDialog", () => {
  test("warns that a dirty worktree is kept, naming its branch, path, and change count", async () => {
    await renderDialog(WORKTREE_THREAD, statusWith(["notes.txt", "README.md"]));

    const alert = document.querySelector("[role=alert]")?.textContent ?? "";
    expect(alert).toContain("scuttle/feature-abc123");
    expect(alert).toContain("2 uncommitted changes");
    expect(alert).toContain(`keeps the worktree and its files at ${PATH}`);
    expect(discardSwitch().getAttribute("aria-checked")).toBe("false");
    expect(document.activeElement?.textContent).toBe("Cancel");
  });

  test("keeps a dirty worktree's changes when the thread is deleted without opting in", async () => {
    const deletes = await renderDialog(WORKTREE_THREAD, statusWith(["notes.txt"]));

    await act(async () => button("Delete thread").click());
    await settle();

    expect(deletes).toEqual([{ discardWorktreeChanges: false }]);
  });

  test("discards a dirty worktree's changes only after the user turns on the switch", async () => {
    const deletes = await renderDialog(WORKTREE_THREAD, statusWith(["notes.txt"]));

    await act(async () => discardSwitch().click());
    await act(async () => button("Delete and discard").click());
    await settle();

    expect(deletes).toEqual([{ discardWorktreeChanges: true }]);
  });

  test("says the changes and worktree go too while the discard switch is on", async () => {
    await renderDialog(WORKTREE_THREAD, statusWith(["notes.txt", "README.md"]));
    const alertText = () => document.querySelector("[role=alert]")?.textContent ?? "";

    await act(async () => discardSwitch().click());

    expect(alertText()).toContain(
      `Deleting the thread permanently discards these changes and removes the worktree at ${PATH}.`,
    );
    expect(alertText()).not.toContain("keeps the worktree");
    expect(button("Delete and discard")).toBeDefined();

    await act(async () => discardSwitch().click());

    expect(alertText()).toContain(`keeps the worktree and its files at ${PATH}`);
    expect(alertText()).not.toContain("discards");
    expect(button("Delete thread")).toBeDefined();
  });

  test("lets a long worktree path wrap only after its separators", async () => {
    await renderDialog(WORKTREE_THREAD, statusWith(["notes.txt"]));

    const spans = document.querySelectorAll("[role=alert] span");
    const path = [...spans].find((span) => span.textContent === PATH);
    expect(path?.querySelectorAll("wbr").length).toBe(3);
  });

  test("says a clean worktree will be removed with the thread", async () => {
    await renderDialog(WORKTREE_THREAD);

    expect(dialogText()).toContain(
      "Its worktree on scuttle/feature-abc123 has no uncommitted changes and will be removed.",
    );
    expect(document.querySelector("[role=alert]")).toBeNull();
  });

  test("says a worktree another thread still uses stays on disk", async () => {
    await renderDialog(WORKTREE_THREAD, { ...statusWith(["notes.txt"]), ownedByThread: false });

    expect(dialogText()).toContain(`Its worktree at ${PATH} stays on disk.`);
    expect(document.querySelector("[role=alert]")).toBeNull();
  });

  test("skips the worktree check for a local thread", async () => {
    await renderDialog(LOCAL_THREAD);

    expect(statusRequests).toEqual([]);
    expect(dialogText()).toContain("“Feature” and its conversation history will be permanently");
    expect(dialogText()).not.toContain("worktree");
  });
});
