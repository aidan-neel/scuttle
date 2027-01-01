import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";
import type { CaptainFacet, CaptainGoal, ThreadAsk } from "@scuttle/contracts";
import { GoalId, ThreadAskId, ThreadId } from "@scuttle/shared/ids";
import { act, type ReactNode, useLayoutEffect } from "react";
import type { WorkspaceState } from "../src/lib/workspace.tsx";
import { resetRenderModeCache } from "../src/lib/renderMode.ts";
import { createInitialWorkspaceState } from "../src/lib/workspaceReducer.ts";
import {
  makeDetail,
  makeThread,
  makeTurn,
  TEST_MODEL,
  TEST_TIME,
} from "./support/workspaceFixtures.ts";

const WORKSPACE = Bun.resolveSync("../src/lib/workspace.tsx", import.meta.dir);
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
};
const SUMMARY = {
  crewCount: 1,
  workingCrewCount: 1,
  crewNeedsYouCount: 0,
  ownNeedsYouCount: 1,
  openPrCount: 0,
  digestPreview: null,
};
const ROOK = makeThread("rook", { title: "Rook", captain: FACET, captainSummary: SUMMARY });
const CREW = makeThread("crew-1", {
  title: "Batch lookups",
  captainThreadId: ROOK.id,
  branch: "rook/batch",
  cwd: "/tmp/batch",
});
const PLAIN = makeThread("plain", { title: "Fix login" });
const CHAT = makeThread("chat-1", { title: "Side chat" });

const GOAL: CaptainGoal = {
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
const ASK: ThreadAsk = {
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

let routes: Record<string, Reply> = {};
let calls: Call[] = [];
let state: WorkspaceState = createInitialWorkspaceState();
let sent: ReadonlyArray<unknown>[] = [];
let originalWorkspace: object;
let originalIsoEffect: object;
let client: typeof import("react-dom/client");
let motion: typeof import("motion/react");
let router: typeof import("@tanstack/react-router");
let sidebar: typeof import("../src/components/captains/integration/LiveSidebar.tsx");
let conversation: typeof import("../src/components/captains/integration/CaptainConversation.tsx");
let workbench: typeof import("../src/components/captains/integration/captainWorkbench.tsx");
let submit: typeof import("../src/components/captains/integration/useCaptainSubmit.ts");
let drive: typeof import("../src/components/captains/integration/DriveWorkspace.tsx");
let events: typeof import("../src/lib/platformEvents.ts");
let root: import("react-dom/client").Root | null = null;
let page: { readonly state: { readonly location: { readonly pathname: string } } };
const realFetch = globalThis.fetch;

const serve = async (input: string | URL | Request, init?: RequestInit) => {
  const request = input instanceof Request ? input : null;
  const url = new URL(request?.url ?? String(input), "http://scuttle.test");
  const method = request?.method ?? init?.method ?? "GET";
  const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : null;
  const call = { method, path: `${url.pathname}${url.search}`, body };
  calls.push(call);
  const reply = routes[`${method} ${call.path}`] ?? routes[`${method} ${url.pathname}`];
  if (reply === undefined) return Response.json({ message: "Not found" }, { status: 404 });
  const value = reply(call);
  return value === undefined ? new Response(null, { status: 204 }) : Response.json(value);
};

const resolved = () => Promise.resolve();
const actionTarget = {
  sendTurn: (...args: ReadonlyArray<unknown>) => {
    sent.push(args);
    return Promise.resolve();
  },
};
const actions = new Proxy(actionTarget, {
  get: (target, key) => Reflect.get(target, key) ?? resolved,
});

beforeAll(async () => {
  originalWorkspace = { ...(await import(WORKSPACE)) };
  originalIsoEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  await mock.module(WORKSPACE, () => ({
    ...originalWorkspace,
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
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
  sidebar = await import("../src/components/captains/integration/LiveSidebar.tsx");
  conversation = await import("../src/components/captains/integration/CaptainConversation.tsx");
  workbench = await import("../src/components/captains/integration/captainWorkbench.tsx");
  submit = await import("../src/components/captains/integration/useCaptainSubmit.ts");
  events = await import("../src/lib/platformEvents.ts");
  drive = await import("../src/components/captains/integration/DriveWorkspace.tsx");
});

beforeEach(() => {
  calls = [];
  sent = [];
  state = {
    ...createInitialWorkspaceState(),
    loading: false,
    threads: [ROOK, CREW, PLAIN, CHAT],
  };
  routes = {
    "GET /api/captains": () => [{ threadId: ROOK.id, captain: FACET, captainSummary: SUMMARY }],
    "GET /api/folders": () => [],
    "GET /api/needs-you/asks": () => [],
    "GET /api/threads/rook/asks": () => [],
    "GET /api/threads/rook/quiet-runs": () => [],
    "GET /api/threads/rook/goals": () => [GOAL],
    "GET /api/goals/goal-1": () => ({ goal: GOAL, points: [] }),
    "GET /api/threads/rook/swarms": () => [],
    "GET /api/threads/rook/subagents": () => [RUN],
    "GET /api/drive/captain/rook/entries": () => [
      entry("AGENTS.md"),
      entry("pages/launch-plan.md"),
      entry("reports/week.html"),
    ],
    "GET /api/drive/captain/rook/file?path=pages%2Flaunch-plan.md": () =>
      file("captain", "rook", "pages/launch-plan.md", "# Ship on Tuesday"),
    "GET /api/drive/captain/rook/file?path=reports%2Fweek.html": () =>
      file("captain", "rook", "reports/week.html", "<script>alert(1)</script><p>Week</p>"),
  };
});

afterEach(async () => {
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

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 25)));

const show = async (children: ReactNode) => {
  const host = document.createElement("div");
  document.body.append(host);
  const rootRoute = router.createRootRoute({ component: () => children });
  const memory = router.createRouter({
    routeTree: rootRoute,
    history: router.createMemoryHistory({ initialEntries: ["/"] }),
  });
  page = memory;
  await memory.load();
  root = client.createRoot(host);
  await act(async () => root?.render(<router.RouterProvider router={memory} />));
  await settle();
};

const all = (selector: string) => [...document.body.querySelectorAll<HTMLElement>(selector)];
const text = () => document.body.textContent ?? "";
const nameOf = (item: HTMLElement) => item.getAttribute("aria-label") ?? item.textContent ?? "";
const named = (selector: string, name: string): HTMLElement => {
  const found = all(selector).find((item) => nameOf(item).includes(name));
  if (found === undefined) throw new Error(`No ${selector} named ${name}`);
  return found;
};
const click = async (target: HTMLElement) => {
  await act(async () => target.click());
  await settle();
};
const posts = () => calls.filter(({ method }) => method !== "GET");

type Workbench =
  import("../src/components/captains/integration/captainWorkbench.tsx").CaptainWorkbench;
type Outcome = Awaited<ReturnType<ReturnType<typeof submit.useCaptainSubmit>>>;

/** The real conversation frame and right pane, with a probe where the transcript goes. */
const showConversation = async (thread = ROOK) => {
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

describe("live sidebar", () => {
  test("lists live Captains, Crew and threads, and links every page", async () => {
    await show(
      <sidebar.LiveSidebar
        showLogo
        onSearch={() => undefined}
        onNewThread={() => undefined}
        onCollapse={() => undefined}
        onPrefetchSettings={() => undefined}
      />,
    );
    expect(text()).toContain("Rook");
    expect(text()).toContain("Fix login");
    const hrefs = all('nav[aria-label="Pages"] a').map((link) => link.getAttribute("href"));
    for (const href of ["/issues", "/pulls", "/automations", "/skills", "/drive"]) {
      expect(hrefs).toContain(href);
    }
    expect(all('a[href="/threads/plain"]')).toHaveLength(1);
  });

  test("renames a thread from its row menu", async () => {
    const renames: ReadonlyArray<unknown>[] = [];
    Reflect.set(actionTarget, "renameThread", (...args: ReadonlyArray<unknown>) => {
      renames.push(args);
      return Promise.resolve();
    });
    await show(
      <sidebar.LiveSidebar
        showLogo
        onSearch={() => undefined}
        onNewThread={() => undefined}
        onCollapse={() => undefined}
        onPrefetchSettings={() => undefined}
      />,
    );
    await act(async () =>
      named('[data-thread-row="plain"]', "Fix login").dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
      ),
    );
    await settle();
    expect(all('[role="menuitem"]').some((item) => nameOf(item).includes("Workers"))).toBe(false);
    await click(named('[role="menuitem"]', "Rename thread"));
    await settle();

    const field = all('[role="dialog"] input')[0];
    if (!(field instanceof HTMLInputElement)) throw new Error("No title field");
    expect(field.value).toBe("Fix login");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        field,
        "Fix sign-in",
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () =>
      field.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    await settle();
    expect(renames).toEqual([["plain", "Fix sign-in"]]);
    Reflect.deleteProperty(actionTarget, "renameThread");
  });
});

describe("live right pane", () => {
  test("loads nothing until it opens, then lists live work", async () => {
    const view = await showConversation();
    expect(all('[role="tablist"]')).toHaveLength(0);
    expect(calls.some(({ path }) => path.endsWith("/subagents"))).toBe(false);

    await act(async () => view.bench().setPaneOpen(true));
    await settle();
    expect(text()).toContain("bundle_kb");
    expect(text()).toContain("Read the importer");
    expect(text()).toContain("Launch plan");
    expect(text()).toContain("Keep awake");
  });

  test("refetches what a server event changed", async () => {
    const view = await showConversation();
    await view.open({ kind: "goals", goalId: GOAL.id });
    routes["GET /api/threads/rook/goals"] = () => [{ ...GOAL, key: "entry_kb" }];
    await act(async () =>
      events.emitPlatformEvents([{ kind: "goals.changed", threadId: ROOK.id }]),
    );
    await settle();
    expect(text()).toContain("entry_kb");
  });

  test("turns Keep awake on", async () => {
    routes["PUT /api/threads/rook/keep-awake"] = () => undefined;
    const view = await showConversation();
    await view.open({ kind: "services", serviceId: null });
    await click(named('[role="switch"]', "Keep awake"));
    expect(posts()).toEqual([
      { method: "PUT", path: "/api/threads/rook/keep-awake", body: { enabled: true } },
    ]);
  });

  test("ticks a goal's criterion", async () => {
    routes["POST /api/goals/goal-1/criteria/c2/toggle"] = () => GOAL;
    const view = await showConversation();
    await view.open({ kind: "goals", goalId: GOAL.id });
    await click(named('[role="checkbox"]', "Drop moment"));
    expect(posts().map(({ path }) => path)).toEqual(["/api/goals/goal-1/criteria/c2/toggle"]);
  });

  test("shows a subagent's own thread below the tree", async () => {
    const view = await showConversation();
    await view.open({ kind: "subagents", runId: null });
    await click(named('[role="treeitem"], button', "Read the importer"));
    expect(text()).toContain("It saves a round trip.");
  });

  test("renders Markdown pages, and HTML pages without scripts", async () => {
    const view = await showConversation();
    await view.open({ kind: "pages", pageId: null, title: null });
    await click(named("button", "Launch plan"));
    expect(text()).toContain("Ship on Tuesday");

    await click(named("button", "All pages"));
    await click(named("button", "Week"));
    const frame = all("iframe")[0];
    expect(frame?.getAttribute("sandbox")).toBe("");
    expect(frame?.getAttribute("srcdoc")).toContain("<p>Week</p>");
  });

  test("fills every other tab", async () => {
    const view = await showConversation();
    const tabs = [
      { kind: "needs-you", requestId: null },
      { kind: "preview", url: null },
      { kind: "design" },
      { kind: "files", path: null },
      { kind: "diff", branch: null },
      { kind: "pr", number: null },
      { kind: "limits" },
    ] as const;
    for (const tab of tabs) {
      await view.open(tab);
      expect({ kind: tab.kind, empty: text().includes("Nothing here yet") }).toEqual({
        kind: tab.kind,
        empty: false,
      });
    }
  });
});

describe("composer commands", () => {
  test("/side starts a side chat and shows it", async () => {
    routes["POST /api/threads/rook/side-chat"] = () => CHAT;
    const view = await showConversation();
    expect(await view.submit("/side Why batch?")).toEqual({ kind: "started" });
    expect(posts()[0]?.body).toEqual({ prompt: "Why batch?" });
    expect(view.bench().paneOpen).toBe(true);
    expect(text()).toContain("It saves a round trip.");
  });

  test("/fork and /fork-summary open the new thread", async () => {
    routes["POST /api/threads/rook/fork"] = () => PLAIN;
    const view = await showConversation();
    await view.submit("/fork Try another way");
    await view.submit("/fork-summary");
    expect(posts().map(({ body }) => body)).toEqual([
      { kind: "fork", prompt: "Try another way" },
      { kind: "fork_summary" },
    ]);
    expect(page.state.location.pathname).toBe("/threads/plain");
  });

  test("/goal creates a goal and opens Goals", async () => {
    routes["POST /api/threads/rook/goals"] = () => GOAL;
    const view = await showConversation();
    await view.submit("/goal bundle_kb < 200kb Smaller bundle");
    expect(posts()[0]?.body).toMatchObject({
      key: "bundle_kb",
      kind: "metric",
      direction: "lower",
      targetValue: 200,
      unit: "kb",
    });
    expect(view.bench().tabs.state.top.activeId).toContain("goals");
  });

  test("/swarm asks for the budget before anything runs", async () => {
    const swarm = {
      id: "swarm-1",
      captainThreadId: ROOK.id,
      goalId: null,
      proposalAskId: ASK.id,
      status: "proposed",
      crewThreadIds: [],
      pattern: "build",
      title: "Add tests",
      brief: "Add tests",
      plannedWorkers: 2,
      maxBudgetUsd: 5,
      maxTurnsPerWorker: 12,
      models: [TEST_MODEL],
      createdAt: TEST_TIME,
      updatedAt: TEST_TIME,
    };
    const view = await showConversation();
    routes["POST /api/threads/rook/swarms"] = () => swarm;
    routes["GET /api/threads/rook/asks"] = () => [ASK];
    await view.submit("/swarm build --workers 2 --budget 5 Add tests");
    expect(posts()[0]?.body).toEqual({
      pattern: "build",
      title: "Add tests",
      brief: "Add tests",
      plannedWorkers: 2,
      maxBudgetUsd: 5,
      maxTurnsPerWorker: 12,
      models: [TEST_MODEL],
    });
    expect(view.bench().openAskId).toBe(ASK.id);
  });

  test("other messages go to the thread as usual", async () => {
    const view = await showConversation();
    expect(await view.submit("/sidebar is broken")).toBeNull();
    expect(await view.submit("Ship it")).toBeNull();
    expect(await view.submit("/goal")).toEqual({ kind: "failed" });
    expect(view.errors).toHaveLength(1);
    expect(posts()).toEqual([]);
  });
});

describe("/drive", () => {
  test("opens a Captain's Drive", async () => {
    routes["GET /api/drive/captain/rook/revisions"] = () => [];
    await show(
      <drive.DriveWorkspace
        drive={{ scope: "captain", id: ThreadId.make("rook") }}
        initialPath="pages/launch-plan.md"
        onDriveChange={() => undefined}
      />,
    );
    expect(all("h1")[0]?.textContent).toBe("Drive");
    expect(text()).toContain("AGENTS.md");
    expect(text()).toContain("Ship on Tuesday");
  });
});
