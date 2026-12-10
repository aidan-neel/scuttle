import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act, type ComponentType, type ReactNode, useEffect } from "react";
import type { Root } from "react-dom/client";
import type { ComposerSubmitPayload } from "../../../src/components/home/Composer.tsx";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { makeDetail, makeThread, TEST_MODEL } from "../../support/workspaceFixtures.ts";

type ClientModule = typeof import("react-dom/client");
type ComposerStubProps = {
  readonly id: string;
  readonly onSubmit: (payload: ComposerSubmitPayload) => Promise<unknown>;
};

const resolveSource = (path: string) => Bun.resolveSync(path, import.meta.dir);
const WORKSPACE = resolveSource("../../../src/lib/workspace.tsx");
const ROUTER = resolveSource("@tanstack/react-router");
const COMPOSER = resolveSource("../../../src/components/home/Composer.tsx");
const PANELS = resolveSource("../../../src/components/thread/ThreadPanels.tsx");
const TURN_LIST = resolveSource("../../../src/components/thread/ThreadTurnList.tsx");
const HEADER_MENU = resolveSource("../../../src/components/thread/ThreadHeaderMenu.tsx");

const THREAD_A = makeThread("thread-a");
const THREAD_B = makeThread("thread-b");
const SEND_ERROR = "Worktree is missing for thread A.";

let state: WorkspaceState = createInitialWorkspaceState();
let params: { readonly threadId: string } = { threadId: THREAD_A.id };
let sendTurn: (threadId: string) => Promise<never> = () => Promise.reject(new Error(SEND_ERROR));
let panelMounts = 0;
let originals: Record<string, object> = {};
let client: ClientModule;
let ThreadPage: ComponentType;
let root: Root | null = null;

const actions = new Proxy(
  {
    loadDelegationLinks: () => Promise.resolve([]),
    setActiveThread: () => undefined,
    sendTurn: (threadId: string) => sendTurn(threadId),
  },
  { get: (target, key) => Reflect.get(target, key) ?? (() => Promise.resolve()) },
);

const stubs: Record<string, () => object> = {
  [WORKSPACE]: () => ({
    ...originals[WORKSPACE],
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
    useThreadDetail: (threadId: string) => state.threadDetails[threadId],
    useWorkspaceActions: () => actions,
  }),
  [ROUTER]: () => ({
    ...originals[ROUTER],
    createFileRoute: () => (options: object) => ({
      options,
      useParams: () => params,
      useSearch: () => ({}),
      useNavigate: () => () => Promise.resolve(),
    }),
    useNavigate: () => () => Promise.resolve(),
  }),
  [COMPOSER]: () => ({
    ...originals[COMPOSER],
    Composer: ({ id, onSubmit }: ComposerStubProps) => (
      <button
        type="button"
        id={id}
        onClick={() =>
          void onSubmit({
            prompt: "hi",
            attachments: [],
            promptChips: [],
            modelSelection: TEST_MODEL,
          })
        }
      >
        Send
      </button>
    ),
  }),
  [PANELS]: () => ({
    ThreadPanels: ({ children }: { readonly children: ReactNode }) => {
      useEffect(() => {
        panelMounts += 1;
      }, []);
      return <>{children}</>;
    },
  }),
  [TURN_LIST]: () => ({ ThreadTurnList: () => null }),
  [HEADER_MENU]: () => ({ ThreadHeaderMenu: () => null }),
};

beforeAll(async () => {
  for (const path of Object.keys(stubs)) originals[path] = { ...(await import(path)) };
  for (const [path, stub] of Object.entries(stubs)) await mock.module(path, stub);
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  const route = await import("../../../src/routes/threads.$threadId.tsx");
  const component = route.Route.options.component;
  if (component === undefined) throw new Error("The thread route has no component.");
  ThreadPage = component;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  panelMounts = 0;
  sendTurn = () => Promise.reject(new Error(SEND_ERROR));
});

afterAll(async () => {
  for (const [path, original] of Object.entries(originals)) {
    await mock.module(path, () => original);
  }
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const showThread = async (threadId: string) => {
  params = { threadId };
  await act(async () => root?.render(<ThreadPage />));
};

const mountThreadA = async () => {
  state = {
    ...createInitialWorkspaceState(),
    delegationLinksEpoch: 0,
    threads: [THREAD_A, THREAD_B],
    threadDetails: {
      [THREAD_A.id]: makeDetail(THREAD_A.id),
      [THREAD_B.id]: makeDetail(THREAD_B.id),
    },
  };
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await showThread(THREAD_A.id);
  return container;
};

const send = async (container: HTMLElement, threadId: string) => {
  const button = container.querySelector<HTMLButtonElement>(`#composer-${threadId}`);
  if (button === null) throw new Error(`No composer for ${threadId}`);
  await act(async () => button.click());
};

describe("thread send error scope", () => {
  test("hides thread A's send error on thread B and after returning to thread A", async () => {
    const container = await mountThreadA();
    await send(container, THREAD_A.id);
    expect(container.textContent).toContain(SEND_ERROR);

    await showThread(THREAD_B.id);
    expect(container.querySelector(`#composer-${THREAD_B.id}`)).not.toBeNull();
    expect(container.textContent).not.toContain(SEND_ERROR);

    await showThread(THREAD_A.id);
    expect(container.textContent).not.toContain(SEND_ERROR);
    expect(panelMounts).toBe(1);
  });

  test("keeps a send that fails after switching away from landing on the next thread", async () => {
    let fail: (error: Error) => void = () => undefined;
    sendTurn = () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      });
    const container = await mountThreadA();
    await send(container, THREAD_A.id);

    await showThread(THREAD_B.id);
    await act(async () => fail(new Error(SEND_ERROR)));
    expect(container.textContent).not.toContain(SEND_ERROR);
  });
});
