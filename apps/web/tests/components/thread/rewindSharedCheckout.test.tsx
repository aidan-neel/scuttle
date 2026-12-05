import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { RewindPreflight, ThreadCheckpoint, ThreadDetail } from "@scuttle/contracts";
import { ThreadId, TurnId } from "@scuttle/shared/ids";
import { act, createRef, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { ComposerHandle } from "../../../src/components/home/Composer.tsx";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import { makeThread, makeTurn } from "../../support/workspaceFixtures.ts";

type ClientModule = typeof import("react-dom/client");
type RewindModule = typeof import("../../../src/components/thread/RewindDialog.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/dialog", import.meta.dir),
);
const THREAD = "rewind-thread";
const RESTORE = "Rewind conversation + restore files";
const CONVERSATION_ONLY = "Rewind conversation only";

const checkpoint = (ordinal: number, turnId?: string): ThreadCheckpoint => ({
  id: `cp-${ordinal}`,
  threadId: ThreadId.make(THREAD),
  ordinal,
  ...(turnId === undefined ? {} : { turnId: TurnId.make(turnId) }),
  ref: `refs/scuttle/cp-${ordinal}`,
  commitOid: `oid-${ordinal}`,
  filesChanged: 0,
  insertions: 0,
  deletions: 0,
  createdAt: "2026-12-04T00:00:00.000Z",
});

const detail: ThreadDetail = {
  thread: makeThread(THREAD),
  turns: [
    makeTurn(THREAD, "t1", { status: "completed" }),
    makeTurn(THREAD, "t2", { status: "completed" }),
  ],
  checkpoints: [checkpoint(0), checkpoint(1, "t1"), checkpoint(2, "t2")],
};

let preflight: () => Promise<RewindPreflight>;
let preflightRequests: Array<readonly [string, number]> = [];
let originalWorkspace: object;
let isoLayoutEffect: object;
let client: ClientModule;
let rewind: RewindModule;
let root: Root | null = null;

beforeAll(async () => {
  originalWorkspace = { ...(await import(WORKSPACE)) };
  isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  await mock.module(WORKSPACE, () => ({
    ...originalWorkspace,
    useWorkspaceActions: () => ({
      rewindThread: async () => {
        throw new Error("Not called in these tests");
      },
      getRewindPreflight: (threadId: string, checkpointOrdinal: number) => {
        preflightRequests.push([threadId, checkpointOrdinal]);
        return preflight();
      },
    }),
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  rewind = await import("../../../src/components/thread/RewindDialog.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  preflightRequests = [];
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => originalWorkspace);
  await mock.module(ISO_LAYOUT_EFFECT, () => isoLayoutEffect);
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const openRewindDialog = async () => {
  const composerRef = createRef<ComposerHandle>();
  let flow: ReturnType<RewindModule["useRewindFlow"]> | null = null;

  function Harness() {
    flow = rewind.useRewindFlow({ detail, composerRef });
    return <rewind.RewindDialog {...flow.dialog} />;
  }

  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<Harness />));
  return (turnId: string) => act(async () => flow?.requestRewind(TurnId.make(turnId)));
};

const radio = (title: string) => {
  const match = [...document.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((button) =>
    button.textContent?.startsWith(title),
  );
  if (match === undefined) throw new Error(`Expected the "${title}" option`);
  return match;
};

const NO_CHANGES = { filesChanged: 0, insertions: 0, deletions: 0 };
const HAND_EDITS = { filesChanged: 2, insertions: 3, deletions: 1 };

const answer = (overrides: Partial<RewindPreflight> = {}) => {
  preflight = async () => ({
    checkoutSharedWith: null,
    workingTreeDiff: HAND_EDITS,
    hasUncheckpointedEdits: false,
    ...overrides,
  });
};

const checkpointLine = () =>
  [...document.querySelectorAll("p")]
    .map((line) => line.textContent ?? "")
    .find((text) => text.startsWith("Checkpoint #")) ?? "";

describe("rewind dialog file-restore option", () => {
  test("disables restoring files, names the sharing thread and preselects conversation only when another thread shares the checkout", async () => {
    answer({ checkoutSharedWith: { id: ThreadId.make("peer"), title: "Fix the login form" } });

    await (
      await openRewindDialog()
    )("t2");

    const restore = radio(RESTORE);
    expect(preflightRequests).toEqual([[THREAD, 1]]);
    expect(restore.disabled).toBe(true);
    expect(restore.getAttribute("aria-checked")).toBe("false");
    expect(restore.textContent).toContain(
      'Unavailable while "Fix the login form" shares this checkout.',
    );
    expect(radio(CONVERSATION_ONLY).getAttribute("aria-checked")).toBe("true");
    expect(document.body.textContent).not.toContain("Restoring files discards");
  });

  test("keeps restoring files enabled and preselected when no other thread shares the checkout", async () => {
    answer();

    await (
      await openRewindDialog()
    )("t2");

    const restore = radio(RESTORE);
    expect(restore.disabled).toBe(false);
    expect(restore.getAttribute("aria-checked")).toBe("true");
    expect(restore.textContent).not.toContain("Unavailable");
    expect(radio(CONVERSATION_ONLY).getAttribute("aria-checked")).toBe("false");
    expect(document.body.textContent).toContain(
      "Restoring files discards edits made after this checkpoint",
    );
  });

  test("opens the dialog for the latest Rewind click when an earlier check answers last", async () => {
    const answers: Array<() => void> = [];
    preflight = () =>
      new Promise((resolve) =>
        answers.push(() =>
          resolve({
            checkoutSharedWith: null,
            workingTreeDiff: NO_CHANGES,
            hasUncheckpointedEdits: false,
          }),
        ),
      );
    const requestRewind = await openRewindDialog();

    const first = requestRewind("t1");
    const second = requestRewind("t2");
    answers[1]?.();
    await second;
    answers[0]?.();
    await first;

    expect(document.body.textContent).toContain("Removes 1 message");
  });

  test("preselects conversation only but keeps restoring files available when the preflight check fails", async () => {
    preflight = async () => {
      throw new Error("offline");
    };

    await (
      await openRewindDialog()
    )("t2");

    expect(radio(RESTORE).disabled).toBe(false);
    expect(radio(CONVERSATION_ONLY).getAttribute("aria-checked")).toBe("true");
    expect(checkpointLine()).not.toContain("no file changes");

    await act(async () => radio(RESTORE).click());

    expect(document.body.textContent).toContain("Restoring files discards");
  });
});

describe("rewind dialog working-tree changes", () => {
  test("shows the live diff against the checkpoint, not the later turns' own edits", async () => {
    answer();

    await (
      await openRewindDialog()
    )("t2");

    expect(checkpointLine()).toContain("Checkpoint #1");
    expect(checkpointLine()).toContain("2 files +3 −1 since");
  });

  test("preselects conversation only and warns about hand edits when later turns changed no files", async () => {
    answer({ hasUncheckpointedEdits: true });

    await (
      await openRewindDialog()
    )("t2");

    expect(radio(CONVERSATION_ONLY).getAttribute("aria-checked")).toBe("true");
    expect(radio(RESTORE).disabled).toBe(false);
    expect(checkpointLine()).not.toContain("no file changes");

    await act(async () => radio(RESTORE).click());

    expect(radio(RESTORE).getAttribute("aria-checked")).toBe("true");
    expect(document.body.textContent).toContain(
      "Restoring files discards edits made after this checkpoint, including edits no checkpoint saved",
    );
  });

  test("says nothing changed and leaves out the warning when the working tree matches the checkpoint", async () => {
    answer({ workingTreeDiff: NO_CHANGES });

    await (
      await openRewindDialog()
    )("t2");

    expect(checkpointLine()).toContain("no file changes since");
    expect(radio(RESTORE).getAttribute("aria-checked")).toBe("true");
    expect(document.body.textContent).not.toContain("Restoring files discards");
  });

  test("preselects conversation only and warns on restore when the server could not compare the working tree", async () => {
    answer({ workingTreeDiff: null });

    await (
      await openRewindDialog()
    )("t2");

    expect(checkpointLine()).toContain("file changes unknown");
    expect(radio(CONVERSATION_ONLY).getAttribute("aria-checked")).toBe("true");

    await act(async () => radio(RESTORE).click());

    expect(document.body.textContent).toContain("Restoring files discards");
  });

  test("counts a file whose change has no line counts", async () => {
    answer({ workingTreeDiff: { filesChanged: 1, insertions: 0, deletions: 0 } });

    await (
      await openRewindDialog()
    )("t2");

    expect(checkpointLine()).toContain("1 file +0 −0 since");
    expect(document.body.textContent).toContain("Restoring files discards");
  });
});

const pressKey = async (key: string) => {
  act(() => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  });
  await act(async () => {});
};

const activateFocused = () =>
  act(async () => {
    if (!(document.activeElement instanceof HTMLElement))
      throw new Error("Expected a focused option");
    document.activeElement.click();
  });

const expectFocusedAndChecked = (title: typeof RESTORE | typeof CONVERSATION_ONLY) => {
  const other = title === RESTORE ? CONVERSATION_ONLY : RESTORE;
  expect(document.activeElement).toBe(radio(title));
  expect(radio(title).getAttribute("aria-checked")).toBe("true");
  expect(radio(other).getAttribute("aria-checked")).toBe("false");
};

describe("rewind dialog keyboard focus", () => {
  test.each([
    ["later turns left uncheckpointed edits", { hasUncheckpointedEdits: true }],
    ["the server could not compare the working tree", { workingTreeDiff: null }],
  ] as const)(
    "focuses the preselected conversation-only option when %s, so activating it keeps it",
    async (_, overrides) => {
      answer(overrides);

      await (
        await openRewindDialog()
      )("t2");

      expectFocusedAndChecked(CONVERSATION_ONLY);
      expect(radio(RESTORE).tabIndex).toBe(-1);

      await activateFocused();

      expectFocusedAndChecked(CONVERSATION_ONLY);
      expect(document.body.textContent).not.toContain("Restoring files discards");
    },
  );

  test("focuses the preselected restore option when the checkout is clean and unshared", async () => {
    answer();

    await (
      await openRewindDialog()
    )("t2");

    expectFocusedAndChecked(RESTORE);
    expect(radio(CONVERSATION_ONLY).tabIndex).toBe(-1);
  });

  test("moves focus and selection between the options with the arrow keys", async () => {
    answer();

    await (
      await openRewindDialog()
    )("t2");

    for (const [key, title] of [
      ["ArrowDown", CONVERSATION_ONLY],
      ["ArrowUp", RESTORE],
      ["ArrowRight", CONVERSATION_ONLY],
      ["ArrowLeft", RESTORE],
    ] as const) {
      await pressKey(key);

      expectFocusedAndChecked(title);
    }
  });

  test("skips the unavailable restore option with the arrow keys when another thread shares the checkout", async () => {
    answer({ checkoutSharedWith: { id: ThreadId.make("peer"), title: "Fix the login form" } });

    await (
      await openRewindDialog()
    )("t2");

    expectFocusedAndChecked(CONVERSATION_ONLY);

    for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) {
      await pressKey(key);

      expectFocusedAndChecked(CONVERSATION_ONLY);
    }
  });
});
