import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, mock } from "bun:test";
import type { CaptainFacet, CaptainGoal, ThreadAsk } from "@scuttle/contracts";
import { GoalId, ThreadAskId, type ThreadId } from "@scuttle/shared/ids";
import { act, type ReactNode, useLayoutEffect } from "react";
import type { WorkspaceState } from "../../src/lib/workspace.tsx";
import { resetRenderModeCache } from "../../src/lib/renderMode.ts";
import { OpenCreateAgentContext } from "../../src/components/shell/openCreateAgent.ts";
import { createInitialWorkspaceState } from "../../src/lib/workspaceReducer.ts";
import { makeDetail, makeThread, makeTurn, TEST_MODEL, TEST_TIME } from "./workspaceFixtures.ts";

const WORKSPACE = Bun.resolveSync("../../src/lib/workspace.tsx", import.meta.dir);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/menu", import.meta.dir),
);

const FACET: CaptainFacet = {
  name: "Rook",
  avatar: { kind: "preset", shape: "bean", color: "blue" },
  description: null,
  alias: null,
  visibility: "private",
  drivePath: "captains/rook",
  limits: { maxBudgetUsd: 20, maxTurns: 12, maxConcurrentCrew: 2, allowedModels: [] },
  defaultModelStack: { coding: TEST_MODEL, review: TEST_MODEL },
  checkInIntervalMinutes: null,
  pinned: false,
  legacyAgentId: null,
  status: null,
};
const SUMMARY = {
  crewCount: 1,
  workingCrewCount: 1,
  crewNeedsYouCount: 0,
  ownNeedsYouCount: 1,
  openPrCount: 0,
  digestPreview: null,
};
export const ROOK = makeThread("rook", { title: "Rook", captain: FACET, captainSummary: SUMMARY });
export const CREW = makeThread("crew-1", {
  title: "Batch lookups",
  captainThreadId: ROOK.id,
  branch: "rook/batch",
  cwd: "/tmp/batch",
});
export const PLAIN = makeThread("plain", { title: "Fix login" });
export const CHAT = makeThread("chat-1", { title: "Side chat" });

export const GOAL: CaptainGoal = {
  id: GoalId.make("goal-1"),
  threadId: ROOK.id,
  key: "bundle_kb",
  title: "Smaller bundle",
  kind: "outcome",
  metricName: null,
  unit: null,
  direction: null,
  targetValue: null,
  currentValue: null,
  criteria: [
    { id: "c1", label: "Split the editor", done: true },
    { id: "c2", label: "Drop moment", done: false },
  ],
  status: "active",
  createdAt: TEST_TIME,
  updatedAt: TEST_TIME,
};
export const ASK: ThreadAsk = {
  id: ThreadAskId.make("ask-1"),
  threadId: ROOK.id,
  sourceTurnId: null,
  crewThreadId: null,
  kind: "budget_proposal",
  title: "Start the swarm?",
  summaryBullets: [],
  options: [
    { id: "approve", label: "Approve" },
    { id: "cancel", label: "Cancel" },
  ],
  recommendedOptionId: null,
  recommendationReason: null,
  allowFreeText: false,
  status: "pending",
  selectedOptionId: null,
  freeTextAnswer: null,
  metadataJson: null,
  createdAt: TEST_TIME,
  resolvedAt: null,
};
const RUN = {
  id: "run-1",
  rootThreadId: ROOK.id,
  parentThreadId: ROOK.id,
  childThreadId: CHAT.id,
  depth: 1,
  dottedPath: "1",
  mode: "read",
  title: "Read the importer",
  status: "running",
  summary: null,
  createdAt: TEST_TIME,
  completedAt: null,
};
const entry = (path: string) => ({ path, kind: "file", sizeBytes: 12, updatedAt: TEST_TIME });
const file = (scope: string, scopeId: string, path: string, content: string) => ({
  scope,
  scopeId,
  path,
  content,
  updatedAt: TEST_TIME,
  revisionId: null,
});

interface Call {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}
type Reply = (call: Call) => unknown;

/** What the fake server answers and records, and the workspace the app reads. */
export const world: {
  routes: Record<string, Reply>;
  calls: Call[];
  state: WorkspaceState;
  pathname: () => string;
} = { routes: {}, calls: [], state: createInitialWorkspaceState(), pathname: () => "" };

let originalWorkspace: object;
let originalIsoEffect: object;
let client: typeof import("react-dom/client");
let motion: typeof import("motion/react");
let router: typeof import("@tanstack/react-router");
let sidebar: typeof import("../../src/components/captains/integration/LiveSidebar.tsx");
let threadFilter: typeof import("../../src/components/shell/threadFilter.tsx");
let conversation: typeof import("../../src/components/captains/integration/CaptainConversation.tsx");
let workbench: typeof import("../../src/components/captains/integration/captainWorkbench.tsx");
let submit: typeof import("../../src/components/captains/integration/useCaptainSubmit.ts");
let drive: typeof import("../../src/components/captains/integration/DriveWorkspace.tsx");
let events: typeof import("../../src/lib/platformEvents.ts");
let root: import("react-dom/client").Root | null = null;
let closePane: (() => void) | null = null;
const realFetch = globalThis.fetch;

const serve = async (input: string | URL | Request, init?: RequestInit) => {
  const request = input instanceof Request ? input : null;
  const url = new URL(request?.url ?? String(input), "http://scuttle.test");
  const method = request?.method ?? init?.method ?? "GET";
  const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : null;
  const call = { method, path: `${url.pathname}${url.search}`, body };
  world.calls.push(call);
  const reply = world.routes[`${method} ${call.path}`] ?? world.routes[`${method} ${url.pathname}`];
  if (reply === undefined) return Response.json({ message: "Not found" }, { status: 404 });
  const value = reply(call);
  return value === undefined ? new Response(null, { status: 204 }) : Response.json(value);
};

const resolved = () => Promise.resolve();
/** Workspace actions a test replaces. Every other action resolves. */
export const actionTarget = {};
const actions = new Proxy(actionTarget, {
  get: (target, key) => Reflect.get(target, key) ?? resolved,
});

/** Each test file calls this, because Bun caches the module and would register its hooks once. */
export function installCaptainsIntegration() {
  beforeAll(async () => {
    originalWorkspace = { ...(await import(WORKSPACE)) };
    originalIsoEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
    await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
    await mock.module(WORKSPACE, () => ({
      ...originalWorkspace,
      useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(world.state),
      useWorkspaceActions: () => actions,
      useThreadDetail: (id: string) =>
        id === CHAT.id
          ? makeDetail(CHAT.id, [
              makeTurn(CHAT.id, "turn-1", {
                userMessage: "Why batch?",
                assistantMessage: "It saves a round trip.",
                status: "completed",
              }),
            ])
          : undefined,
    }));
    GlobalRegistrator.register({ url: "http://scuttle.test/" });
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    globalThis.fetch = Object.assign(serve, { preconnect: realFetch.preconnect });
    client = await import("react-dom/client");
    motion = await import("motion/react");
    motion.MotionGlobalConfig.skipAnimations = true;
    router = await import("@tanstack/react-router");
    sidebar = await import("../../src/components/captains/integration/LiveSidebar.tsx");
    threadFilter = await import("../../src/components/shell/threadFilter.tsx");
    conversation =
      await import("../../src/components/captains/integration/CaptainConversation.tsx");
    workbench = await import("../../src/components/captains/integration/captainWorkbench.tsx");
    submit = await import("../../src/components/captains/integration/useCaptainSubmit.ts");
    events = await import("../../src/lib/platformEvents.ts");
    drive = await import("../../src/components/captains/integration/DriveWorkspace.tsx");
  });

  beforeEach(() => {
    world.calls = [];
    world.state = {
      ...createInitialWorkspaceState(),
      loading: false,
      threads: [ROOK, CREW, PLAIN, CHAT],
    };
    world.routes = {
      "GET /api/captains": () => [{ threadId: ROOK.id, captain: FACET, captainSummary: SUMMARY }],
      "GET /api/folders": () => [],
      "GET /api/needs-you/asks": () => [],
      "GET /api/threads/rook/asks": () => [],
      "GET /api/threads/rook/quiet-runs": () => [],
      "GET /api/threads/rook/goals": () => [GOAL],
      "GET /api/goals/goal-1": () => ({ goal: GOAL, points: [] }),
      "GET /api/threads/rook/swarms": () => [],
      "GET /api/threads/rook/subagents": () => [RUN],
      "GET /api/drive/captain/rook/entries?recursive=1": () => ({
        tree: [entry("AGENTS.md"), entry("pages/launch-plan.md"), entry("reports/week.html")],
      }),
      "GET /api/drive/captain/rook/file?path=pages%2Flaunch-plan.md": () =>
        file("captain", "rook", "pages/launch-plan.md", "# Ship on Tuesday"),
      "GET /api/drive/captain/rook/file?path=reports%2Fweek.html": () =>
        file("captain", "rook", "reports/week.html", "<script>alert(1)</script><p>Week</p>"),
    };
  });

  afterEach(async () => {
    // The app remembers an open pane in memory, which outlives the page.
    await act(async () => closePane?.());
    closePane = null;
    await act(async () => root?.unmount());
    root = null;
    document.body.innerHTML = "";
    localStorage.clear();
  });

  afterAll(async () => {
    await mock.module(WORKSPACE, () => originalWorkspace);
    await mock.module(ISO_LAYOUT_EFFECT, () => originalIsoEffect);
    motion.MotionGlobalConfig.skipAnimations = false;
    resetRenderModeCache();
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    await GlobalRegistrator.unregister();
    globalThis.fetch = realFetch;
  });
}

export const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 25)));

export const show = async (children: ReactNode) => {
  const host = document.createElement("div");
  document.body.append(host);
  const rootRoute = router.createRootRoute({ component: () => children });
  const memory = router.createRouter({
    routeTree: rootRoute,
    history: router.createMemoryHistory({ initialEntries: ["/"] }),
  });
  world.pathname = () => memory.state.location.pathname;
  await memory.load();
  root = client.createRoot(host);
  await act(async () => root?.render(<router.RouterProvider router={memory} />));
  await settle();
};

export const all = (selector: string) => [...document.body.querySelectorAll<HTMLElement>(selector)];
export const text = () => document.body.textContent ?? "";
export const nameOf = (item: HTMLElement) =>
  item.getAttribute("aria-label") ?? item.textContent ?? "";
export const named = (selector: string, name: string): HTMLElement => {
  const found = all(selector).find((item) => nameOf(item).includes(name));
  if (found === undefined) throw new Error(`No ${selector} named ${name}`);
  return found;
};
export const click = async (target: HTMLElement) => {
  await act(async () => target.click());
  await settle();
};
export const showSidebar = (onCreateCaptain = () => undefined) =>
  show(
    <threadFilter.ThreadFilterProvider>
      <OpenCreateAgentContext value={onCreateCaptain}>
        <sidebar.LiveSidebar
          showLogo
          onSearch={() => undefined}
          onNewThread={() => undefined}
          onCollapse={() => undefined}
          onPrefetchSettings={() => undefined}
        />
      </OpenCreateAgentContext>
    </threadFilter.ThreadFilterProvider>,
  );
export const showDrive = (captainId: ThreadId, initialPath: string) =>
  show(
    <drive.DriveWorkspace
      drive={{ scope: "captain", id: captainId }}
      initialPath={initialPath}
      onDriveChange={() => undefined}
    />,
  );
export const emitGoalsChanged = (threadId: ThreadId) =>
  act(async () => events.emitPlatformEvents([{ kind: "goals.changed", threadId }]));
export const posts = () => world.calls.filter(({ method }) => method !== "GET");

type Workbench =
  import("../../src/components/captains/integration/captainWorkbench.tsx").CaptainWorkbench;
type Outcome = Awaited<ReturnType<ReturnType<typeof submit.useCaptainSubmit>>>;

/** The real conversation frame and right pane, with a probe where the transcript goes. */
export const showConversation = async (thread = ROOK) => {
  let bench: Workbench | null = null;
  let send: ReturnType<typeof submit.useCaptainSubmit> | null = null;
  const errors: string[] = [];
  const prompts: string[] = [];
  function Probe() {
    bench = workbench.useCaptainWorkbench();
    send = submit.useCaptainSubmit({ thread, onError: (message) => errors.push(message) });
    return null;
  }
  await show(
    <workbench.CaptainWorkbenchProvider thread={thread}>
      <conversation.CaptainConversation
        thread={thread}
        turns={[]}
        headerMenu={null}
        titleSlot={null}
        onSendToThread={async (prompt) => {
          prompts.push(prompt);
        }}
      >
        <Probe />
      </conversation.CaptainConversation>
    </workbench.CaptainWorkbenchProvider>,
  );
  const current = (): Workbench => {
    if (bench === null) throw new Error("No workbench");
    return bench;
  };
  closePane = () => current().setPaneOpen(false);
  return {
    errors,
    prompts,
    bench: current,
    open: async (tab: Parameters<Workbench["openTab"]>[0]) => {
      await act(async () => current().openTab(tab));
      await settle();
    },
    submit: async (prompt: string): Promise<Outcome> => {
      let outcome: Outcome = null;
      await act(async () => {
        outcome =
          (await send?.({
            prompt,
            attachments: [],
            promptChips: [],
            modelSelection: TEST_MODEL,
          })) ?? null;
      });
      await settle();
      return outcome;
    },
  };
};
