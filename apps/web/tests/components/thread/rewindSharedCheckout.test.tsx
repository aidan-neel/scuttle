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
  filesChanged: ordinal,
  insertions: ordinal * 3,
  deletions: ordinal,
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
let preflightThreadIds: string[] = [];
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
      getRewindPreflight: (threadId: string) => {
        preflightThreadIds.push(threadId);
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
  preflightThreadIds = [];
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

describe("rewind dialog file-restore option", () => {
  test("disables restoring files, names the sharing thread and preselects conversation only when another thread shares the checkout", async () => {
    preflight = async () => ({
      checkoutSharedWith: { id: ThreadId.make("peer"), title: "Fix the login form" },
    });

    await (
      await openRewindDialog()
    )("t2");

    const restore = radio(RESTORE);
    expect(preflightThreadIds).toEqual([THREAD]);
    expect(restore.disabled).toBe(true);
    expect(restore.getAttribute("aria-checked")).toBe("false");
    expect(restore.textContent).toContain(
      'Unavailable while "Fix the login form" shares this checkout.',
    );
    expect(radio(CONVERSATION_ONLY).getAttribute("aria-checked")).toBe("true");
    expect(document.body.textContent).not.toContain("Restoring files discards");
  });

  test("keeps restoring files enabled and preselected when no other thread shares the checkout", async () => {
    preflight = async () => ({ checkoutSharedWith: null });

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
      new Promise((resolve) => answers.push(() => resolve({ checkoutSharedWith: null })));
    const requestRewind = await openRewindDialog();

    const first = requestRewind("t1");
    const second = requestRewind("t2");
    answers[1]?.();
    await second;
    answers[0]?.();
    await first;

    expect(document.body.textContent).toContain("Removes 1 message");
  });

  test("falls back to restoring files when the shared-checkout check fails, leaving the server guard to decide", async () => {
    preflight = async () => {
      throw new Error("offline");
    };

    await (
      await openRewindDialog()
    )("t2");

    expect(radio(RESTORE).disabled).toBe(false);
    expect(radio(RESTORE).getAttribute("aria-checked")).toBe("true");
  });
});
