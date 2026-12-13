import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { ThreadDetail } from "@scuttle/contracts";
import * as motion from "motion/react";
import { act, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import { COMPOSER_DRAFTS_KEY } from "../../../src/components/home/composerDrafts.ts";
import {
  createInitialWorkspaceState,
  type WorkspaceState,
} from "../../../src/lib/workspaceReducer.ts";
import { makeDetail, makeTurn, TEST_TIME } from "../../support/workspaceFixtures.ts";

type ClientModule = typeof import("react-dom/client");
type ViewModule = typeof import("../../../src/components/thread/ThreadView.tsx");

const resolve = (path: string) => Bun.resolveSync(path, import.meta.dir);
const WORKSPACE = resolve("../../../src/lib/workspace.tsx");
const ROUTER = resolve("@tanstack/react-router");
const TURN_LIST = resolve("../../../src/components/thread/ThreadTurnList.tsx");
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  resolve("@base-ui/react/dialog"),
);

const THREAD_A = makeDetail("thread-a", [
  makeTurn("thread-a", "turn-a1", { status: "completed", startedAt: TEST_TIME }),
]);
const THREAD_B = makeDetail("thread-b", [
  makeTurn("thread-b", "turn-b1", { status: "completed", startedAt: TEST_TIME }),
]);
const SEND_ERROR = "send exploded";
const noop = () => undefined;

let state: WorkspaceState = createInitialWorkspaceState();
let sendTurn = (): Promise<never> => Promise.reject(new Error(SEND_ERROR));
let originals: Record<string, object> = {};
let client: ClientModule;
let view: ViewModule;
let root: Root | null = null;
let realFetch: typeof fetch;

const resolveAction = () => Promise.resolve();
const actions = new Proxy(
  {
    loadDelegationLinks: () => Promise.resolve([]),
    loadThreadDelegations: resolveAction,
    loadThreadDetail: resolveAction,
    loadBranches: resolveAction,
    setActiveThread: noop,
    sendTurn: () => sendTurn(),
  },
  { get: (target, key) => Reflect.get(target, key) ?? resolveAction },
);

const stubs: Record<string, () => object> = {
  [WORKSPACE]: () => ({
    ...originals[WORKSPACE],
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
    useWorkspaceActions: () => actions,
  }),
  [ROUTER]: () => ({
    ...originals[ROUTER],
    useNavigate: () => () => Promise.resolve(),
  }),
  [TURN_LIST]: () => ({
    ThreadTurnList: ({ turns }: { readonly turns: ReadonlyArray<{ readonly id: string }> }) => (
      <div data-turn-ids={turns.map((turn) => turn.id).join(",")} />
    ),
  }),
  [ISO_LAYOUT_EFFECT]: () => ({ useIsoLayoutEffect: useLayoutEffect }),
};

beforeAll(async () => {
  for (const path of Object.keys(stubs)) originals[path] = { ...(await import(path)) };
  for (const [path, stub] of Object.entries(stubs)) await mock.module(path, stub);
  motion.MotionGlobalConfig.skipAnimations = true;
  GlobalRegistrator.register({ url: "http://scuttle.test/" });
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  realFetch = globalThis.fetch;
  globalThis.fetch = Object.assign(async () => new Response(null, { status: 204 }), {
    preconnect: () => undefined,
  });
  client = await import("react-dom/client");
  view = await import("../../../src/components/thread/ThreadView.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  localStorage.clear();
  sendTurn = () => Promise.reject(new Error(SEND_ERROR));
});

afterAll(async () => {
  for (const [path, original] of Object.entries(originals)) {
    await mock.module(path, () => original);
  }
  motion.MotionGlobalConfig.skipAnimations = false;
  globalThis.fetch = realFetch;
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const workspaceState = (): WorkspaceState => ({
  ...createInitialWorkspaceState(),
  loading: false,
  syncEpoch: 0,
  delegationLinksEpoch: 0,
  threads: [THREAD_A.thread, THREAD_B.thread],
  threadDetailEpochs: { [THREAD_A.thread.id]: 0, [THREAD_B.thread.id]: 0 },
});

const seedDrafts = () => {
  const entries = [
    { key: "thread:thread-a", text: "draft A" },
    { key: "thread:thread-b", text: "draft B" },
  ];
  localStorage.setItem(COMPOSER_DRAFTS_KEY, JSON.stringify(entries));
};

const threadView = (detail: ThreadDetail) => (
  <view.ThreadView
    detail={detail}
    crewDelegation={undefined}
    jumpTurnId={undefined}
    onJumpHandled={noop}
    onOpenThread={noop}
  />
);

const mountThread = async (detail: ThreadDetail) => {
  seedDrafts();
  state = workspaceState();
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(threadView(detail)));
  return container;
};

const switchThread = async (detail: ThreadDetail) => {
  await act(async () => root?.render(threadView(detail)));
};

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

const editorOf = (container: HTMLElement) => {
  const editor = container.querySelector<HTMLElement>("[data-composer-input]");
  if (editor === null) throw new Error("The composer has no editor.");
  return editor;
};

const turnIds = (container: HTMLElement) =>
  container.querySelector("[data-turn-ids]")?.getAttribute("data-turn-ids") ?? null;

const sendState = (container: HTMLElement) =>
  container.querySelector("[data-send-state]")?.getAttribute("data-send-state") ?? null;

describe("thread view across a switch", () => {
  test("keeps one Lexical editor mounted while swapping drafts and turns", async () => {
    const container = await mountThread(THREAD_A);
    const editor = editorOf(container);
    expect(editor.getAttribute("id")).toBe("composer-thread-a");
    expect(editor.textContent).toBe("draft A");
    expect(turnIds(container)).toBe("turn-a1");
    expect(sendState(container)).toBe("ready");

    await switchThread(THREAD_B);
    expect(editorOf(container)).toBe(editor);
    expect(editor.getAttribute("id")).toBe("composer-thread-b");
    expect(editor.textContent).toBe("draft B");
    expect(container.textContent).not.toContain("draft A");
    expect(turnIds(container)).toBe("turn-b1");
    expect(sendState(container)).toBe("ready");

    await switchThread(THREAD_A);
    expect(editorOf(container)).toBe(editor);
    expect(editor.textContent).toBe("draft A");
    expect(turnIds(container)).toBe("turn-a1");
  });

  test("empties the editor when the next thread has no draft", async () => {
    const container = await mountThread(THREAD_A);
    const editor = editorOf(container);
    expect(editor.textContent).toBe("draft A");

    localStorage.removeItem(COMPOSER_DRAFTS_KEY);
    await switchThread(THREAD_B);

    expect(editorOf(container)).toBe(editor);
    expect(editor.textContent).toBe("");
    expect(sendState(container)).toBe("empty");
  });

  test("clears a failed send instead of carrying it to the next thread", async () => {
    const container = await mountThread(THREAD_A);
    const form = container.querySelector<HTMLFormElement>("[data-composer] form");
    if (form === null) throw new Error("The composer has no form.");
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await settle();
    expect(container.textContent).toContain(SEND_ERROR);

    await switchThread(THREAD_B);
    expect(editorOf(container).textContent).toBe("draft B");
    expect(container.textContent).not.toContain(SEND_ERROR);

    await switchThread(THREAD_A);
    expect(container.textContent).not.toContain(SEND_ERROR);
  });
});
