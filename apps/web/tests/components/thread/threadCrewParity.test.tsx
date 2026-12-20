import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { CrewApproval, ThreadTurn } from "@scuttle/contracts";
import { AgentDelegationId, ApprovalId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { act, type ComponentType, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import {
  linkOf,
  makeDelegation,
  makeDetail,
  makeThread,
  makeTurn,
  TEST_TIME,
} from "../../support/workspaceFixtures.ts";

type ClientModule = typeof import("react-dom/client");
type ComposerStubProps = {
  readonly id: string;
  readonly stoppable?: boolean;
  readonly onStop?: () => void;
};
type TurnListStubProps = {
  readonly turns: ReadonlyArray<ThreadTurn>;
  readonly renderAfterTurn?: ((turnId: string) => ReactNode) | undefined;
};

const resolveSource = (path: string) => Bun.resolveSync(path, import.meta.dir);
const WORKSPACE = resolveSource("../../../src/lib/workspace.tsx");
const ROUTER = resolveSource("@tanstack/react-router");
const COMPOSER = resolveSource("../../../src/components/home/Composer.tsx");
const PANELS = resolveSource("../../../src/components/thread/ThreadPanels.tsx");
const TURN_LIST = resolveSource("../../../src/components/thread/ThreadTurnList.tsx");
const HEADER_MENU = resolveSource("../../../src/components/thread/ThreadHeaderMenu.tsx");
const CREW_APPROVALS = resolveSource("../../../src/components/thread/useCrewApprovals.ts");

const THREAD = "thread-a";
const WORKER = "worker-1";

let state: WorkspaceState = createInitialWorkspaceState();
let params: { readonly threadId: string } = { threadId: THREAD };
let originals: Record<string, object> = {};
let client: ClientModule;
let ThreadPage: ComponentType;
let root: Root | null = null;
let composerProps: ComposerStubProps | null = null;
let stoppedWorkers: Array<string> = [];
let interrupted: Array<string> = [];
let crewApprovals: ReadonlyArray<CrewApproval> = [];

const actions = new Proxy(
  {
    loadDelegationLinks: () => Promise.resolve([]),
    loadThreadDelegations: () => Promise.resolve(),
    setActiveThread: () => undefined,
    stopWorkers: (threadId: string) => {
      stoppedWorkers.push(threadId);
      return Promise.resolve();
    },
    interruptTurn: (threadId: string) => {
      interrupted.push(threadId);
      return Promise.resolve();
    },
    respondApproval: () => Promise.resolve(),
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
    Composer: (props: ComposerStubProps) => {
      composerProps = props;
      return (
        <button
          type="button"
          data-stoppable={String(props.stoppable ?? false)}
          onClick={() => props.onStop?.()}
        >
          Stop
        </button>
      );
    },
  }),
  [CREW_APPROVALS]: () => ({
    useCrewApprovals: () => ({ approvals: crewApprovals, resolve: () => undefined }),
  }),
  [PANELS]: () => ({
    ThreadPanels: ({ children }: { readonly children: ReactNode }) => <>{children}</>,
  }),
  [TURN_LIST]: () => ({
    ThreadTurnList: ({ turns, renderAfterTurn }: TurnListStubProps) => (
      <div>
        {turns.map((turn) => (
          <div key={turn.id}>
            <article data-turn-id={turn.id} />
            {renderAfterTurn?.(turn.id)}
          </div>
        ))}
      </div>
    ),
  }),
  [HEADER_MENU]: () => ({ ThreadHeaderMenu: () => null }),
};

beforeAll(async () => {
  for (const path of Object.keys(stubs)) originals[path] = { ...(await import(path)) };
  for (const [path, stub] of Object.entries(stubs)) await mock.module(path, stub);
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  const motion = await import("motion/react");
  motion.MotionGlobalConfig.skipAnimations = true;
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
  composerProps = null;
  stoppedWorkers = [];
  interrupted = [];
  crewApprovals = [];
});

afterAll(async () => {
  for (const [path, original] of Object.entries(originals)) {
    await mock.module(path, () => original);
  }
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const delegation = makeDelegation("delegation-1", {
  parentThreadId: ThreadId.make(THREAD),
  childThreadId: ThreadId.make(WORKER),
  title: "Search the terminal",
  createdAt: "2026-11-26T00:01:00.000Z",
});

const workerAsk: CrewApproval = {
  approval: {
    id: ApprovalId.make("approval-1"),
    threadId: ThreadId.make(WORKER),
    turnId: TurnId.make("worker-turn-1"),
    kind: "permission",
    title: "Approve shell command",
    options: [
      { id: "allow", label: "Allow" },
      { id: "decline", label: "Deny" },
    ],
    status: "pending",
    createdAt: TEST_TIME,
  },
  delegationId: AgentDelegationId.make("delegation-1"),
  childThreadId: ThreadId.make(WORKER),
  key: WORKER,
  title: "Search the terminal",
};

const mount = async (running: boolean, starting = false) => {
  const worker = { ...delegation, starting };
  const thread = makeThread(THREAD, {
    status: running
      ? { kind: "running", startedAt: TEST_TIME, phase: "working" }
      : { kind: "idle" },
  });
  const turn = makeTurn(THREAD, "turn-1", {
    status: running ? "running" : "completed",
    assistantMessage: "done",
  });
  state = {
    ...createInitialWorkspaceState(),
    loading: false,
    threads: [
      thread,
      makeThread(WORKER, {
        status: starting
          ? { kind: "idle" }
          : { kind: "running", startedAt: TEST_TIME, phase: "working" },
      }),
    ],
    threadDetails: {
      ...(starting ? { [WORKER]: makeDetail(WORKER, []) } : {}),
      [THREAD]: makeDetail(THREAD, [turn], { status: thread.status }),
    },
    threadDelegations: { [THREAD]: [worker] },
    delegationLinks: [linkOf(worker)],
  };
  crewApprovals = running ? [] : [workerAsk];
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<ThreadPage />));
  return container;
};

describe("thread crew parity", () => {
  test("keeps a starting worker with no turns live", async () => {
    const container = await mount(true, true);
    expect(container.querySelector("[data-crew-header]")?.textContent).toContain("working");
    expect(container.querySelector("[data-crew-row='live']")).not.toBeNull();
  });

  test("shows the waiting crew receipt and worker ask in the transcript tail, with no dock above the composer", async () => {
    const container = await mount(false);

    expect(container.querySelector("[data-crew-dock]")).toBeNull();
    expect(container.querySelector("[data-bot-tail] [data-crew-receipt]")?.textContent).toBe(
      "1 worker needs you",
    );
    expect(container.querySelector('[data-bot-tail] [data-crew-ask="approval-1"]')).not.toBeNull();
    const show = container.querySelector<HTMLButtonElement>('button[aria-label="Show workers"]');
    await act(async () => show?.click());
    expect(container.querySelector("[data-crew-worker]")).not.toBeNull();
    expect(container.querySelector(".bot-identicon")).toBeNull();
    expect(container.querySelector("[data-crew-row]")?.className).toContain("items-start");
    expect(composerProps?.stoppable).toBe(true);

    const stop = container.querySelector<HTMLButtonElement>("button[data-stoppable]");
    await act(async () => stop?.click());
    expect(stoppedWorkers).toEqual([THREAD]);
    expect(interrupted).toEqual([]);
  });

  test("a running turn keeps the composer Stop on the turn itself", async () => {
    const container = await mount(true);

    expect(container.querySelector("[data-crew-dock]")).toBeNull();
    expect(container.querySelector("[data-bot-tail] [data-crew-row='live']")).not.toBeNull();
    expect(composerProps?.stoppable).toBe(false);

    const stop = container.querySelector<HTMLButtonElement>("button[data-stoppable]");
    await act(async () => stop?.click());
    expect(interrupted).toEqual([THREAD]);
    expect(stoppedWorkers).toEqual([]);
  });
});
