import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { GitStatus, PreviewTab, Project, Thread } from "@scuttle/contracts";
import { ApprovalId, PreviewTabId, ProjectId, TurnId } from "@scuttle/shared/ids";
import * as motion from "motion/react";
import { act, type ReactNode, useEffect, useLayoutEffect } from "react";
import type { Root } from "react-dom/client";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { useThreadPanel } from "../../../src/components/thread/panelContext.ts";
import { makeAgent, makeThread, makeTurn, TEST_TIME } from "../../support/workspaceFixtures.ts";

type PanelsModule = typeof import("../../../src/components/thread/ThreadPanels.tsx");
type EventsModule = typeof import("../../../src/lib/platformEvents.ts");

const resolve = (path: string) => Bun.resolveSync(path, import.meta.dir);
const WORKSPACE = resolve("../../../src/lib/workspace.tsx");
const PLATFORM = resolve("../../../src/lib/platformEvents.ts");
const GIT_STATUS = resolve("../../../src/components/git/useGitStatus.ts");
const PR_WATCHES = resolve("../../../src/components/git/PrWatchSection.tsx");
const DESIGN = resolve("../../../src/components/design/useThreadDesign.ts");
const GIT_SURFACE = resolve("../../../src/components/preview/GitSurface.tsx");
const CREW_RAIL = resolve("../../../src/components/thread/crew/CrewRail.tsx");
const HEADER = resolve("../../../src/components/shell/WorkspaceHeaderContext.tsx");
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/button", import.meta.dir),
);

const project = (id: string, isScratch: boolean): Project => ({
  id: ProjectId.make(id),
  name: id,
  path: `/repo/${id}`,
  defaultBranch: "main",
  isGitRepo: !isScratch,
  isScratch,
  createdAt: TEST_TIME,
  updatedAt: TEST_TIME,
});

const REPO: GitStatus = {
  kind: "repo",
  branch: "main",
  upstream: null,
  ahead: 0,
  behind: 0,
  hasCommits: true,
  remote: null,
  forge: "github",
  files: [],
  summary: { changed: 3, staged: 0, untracked: 0, conflicted: 0, additions: 0, deletions: 0 },
};

const RUNNING: Thread["status"] = { kind: "running", startedAt: TEST_TIME, phase: "working" };
const BOT_THREAD = makeThread("thread-bot", { status: RUNNING });
const SCRATCH_THREAD = makeThread("thread-scratch", { projectId: ProjectId.make("scratch") });

const state: WorkspaceState = {
  ...createInitialWorkspaceState(),
  loading: false,
  projects: [project("proj-1", false), project("scratch", true)],
  agents: [makeAgent("builder", "thread-bot", { name: "Builder" })],
};

const previewTab = (threadId: string): PreviewTab => ({
  id: PreviewTabId.make("tab-1"),
  threadId: makeThread(threadId).id,
  url: "http://localhost:5173/login",
  title: "Sign in",
  loading: false,
  width: 1024,
  height: 768,
  mobile: false,
  colorScheme: "system",
  consoleErrorCount: 0,
  networkErrorCount: 0,
  revision: 1,
  updatedAt: TEST_TIME,
});

const fakeApi = {
  listPreviewTabs: async () => [],
  previewScreenshotUrl: () => "data:image/png;base64,",
  snapshotPreviewTab: async () => ({ consoleErrors: [], networkErrors: [] }),
  actPreviewTab: async () => undefined,
};

let originals: ReadonlyArray<readonly [string, Record<string, unknown>]> = [];
let client: typeof import("react-dom/client");
let panels: PanelsModule;
let events: EventsModule;
let root: Root | null = null;

beforeAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = true;
  const paths = [
    WORKSPACE,
    PLATFORM,
    GIT_STATUS,
    PR_WATCHES,
    DESIGN,
    GIT_SURFACE,
    CREW_RAIL,
    HEADER,
    ISO_LAYOUT_EFFECT,
  ];
  originals = await Promise.all(
    paths.map(async (path) => [path, { ...(await import(path)) }] as const),
  );
  const original = (path: string) => originals.find(([p]) => p === path)?.[1] ?? {};
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  await mock.module(WORKSPACE, () => ({
    ...original(WORKSPACE),
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
  }));
  await mock.module(PLATFORM, () => ({
    ...original(PLATFORM),
    getPlatformApi: () => Promise.resolve(fakeApi),
  }));
  await mock.module(GIT_STATUS, () => ({
    useGitStatus: () => ({ status: REPO, error: null, loading: false }),
  }));
  await mock.module(PR_WATCHES, () => ({
    ...original(PR_WATCHES),
    useThreadPrWatches: () => ({ watches: [] }),
  }));
  await mock.module(DESIGN, () => ({ useThreadDesign: () => ({ files: [] }) }));
  await mock.module(GIT_SURFACE, () => ({
    GitSurface: ({ kind }: { readonly kind: string }) => <section aria-label={`Git ${kind}`} />,
  }));
  await mock.module(CREW_RAIL, () => ({ CrewRail: () => <aside data-crew-rail="" /> }));
  await mock.module(HEADER, () => ({
    WorkspaceHeaderActions: ({ children }: { readonly children: ReactNode }) => (
      <header>{children}</header>
    ),
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  events = await import("../../../src/lib/platformEvents.ts");
  panels = await import("../../../src/components/thread/ThreadPanels.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  motion.MotionGlobalConfig.skipAnimations = false;
  for (const [path, original] of originals) await mock.module(path, () => original);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const mount = async (thread: Thread, Panels = panels.ThreadWorkspacePanels) => {
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () => {
    root?.render(
      <Panels thread={thread} turns={[]} onSendToThread={async () => undefined}>
        <p>Transcript</p>
      </Panels>,
    );
  });
};

const openTab = async (thread: Thread) => {
  await act(async () => {
    events.emitPlatformEvents([{ kind: "preview.updated", tab: previewTab(thread.id) }]);
  });
};

const workspace = () => document.querySelector('aside[aria-label="Workspace"]');

const railButtons = () => [
  ...document.querySelectorAll<HTMLButtonElement>('nav[aria-label="Workspace"] button'),
];

const railButton = (name: string) => {
  const button = railButtons().find((b) => b.getAttribute("aria-label")?.startsWith(name));
  if (button === undefined) throw new Error(`No ${name} rail button`);
  return button;
};

const buttonNamed = (text: string) => {
  const button = [...document.querySelectorAll("button")].find((b) => b.textContent === text);
  if (button === undefined) throw new Error(`No ${text} button`);
  return button;
};

const click = async (element: HTMLElement) => {
  await act(async () => element.click());
};

describe("thread panels with the right sidebar turned off", () => {
  test.each([
    ["a bot thread", BOT_THREAD],
    ["a thread without a project", SCRATCH_THREAD],
  ])("shows only the conversation and crew rail on %s", async (_, thread) => {
    await mount(thread, panels.ThreadPanels);
    await openTab(thread);

    const labels = [...document.querySelectorAll("header button")]
      .map((b) => b.getAttribute("aria-label"))
      .filter((label) => label !== "Expand sidebar");
    expect(labels).toEqual(["Show live crew rail"]);
    expect(workspace()).toBeNull();
    expect(document.querySelector("[data-side-pane]")).toBeNull();
    expect(document.body.textContent).toContain("Transcript");
  });

  test("announces Input needed once the scroll pill reports a permission out of view", async () => {
    const asking = ApprovalId.make("approval-1");
    const turn = makeTurn(BOT_THREAD.id, "turn-1", {
      approvals: [
        {
          id: asking,
          threadId: BOT_THREAD.id,
          turnId: TurnId.make("turn-1"),
          kind: "permission",
          title: "Run bun test",
          options: [{ id: "allow", label: "Allow once" }],
          status: "pending",
          createdAt: TEST_TIME,
        },
      ],
    });
    const OutOfView = () => {
      const { announce } = useThreadPanel();
      useEffect(() => announce(asking), [announce]);
      return null;
    };
    const host = document.createElement("div");
    document.body.append(host);
    root = client.createRoot(host);
    await act(async () => {
      root?.render(
        <panels.ThreadPanels
          thread={BOT_THREAD}
          turns={[turn]}
          onSendToThread={async () => undefined}
        >
          <OutOfView />
        </panels.ThreadPanels>,
      );
    });

    const said = [...document.querySelectorAll('[role="status"]')].map((el) => el.textContent);
    expect(said).toContain("Input needed");
  });
});

describe("thread workspace pane", () => {
  test("opens on the browser when the bot opens a preview tab, with the bot driving", async () => {
    await mount(BOT_THREAD);
    expect(workspace()).toBeNull();

    await openTab(BOT_THREAD);

    expect(workspace()).not.toBeNull();
    expect(railButton("Browser").getAttribute("aria-pressed")).toBe("true");
    expect(document.body.textContent).toContain("Builder is driving");
    expect(document.body.textContent).toContain("Opened");
  });

  test("places the crew rail toggle before the workspace toggle in the title bar", async () => {
    await mount(BOT_THREAD);
    const labels = [...document.querySelectorAll("header button")]
      .map((b) => b.getAttribute("aria-label"))
      .filter((label) => label !== "Expand sidebar");
    expect(labels).toEqual(["Show live crew rail", "Show workspace"]);
  });

  test("switches between Browser, Changes, PR, and Console from the rail, which also lists Simulator", async () => {
    await mount(BOT_THREAD);
    await openTab(BOT_THREAD);
    expect(railButtons().map((b) => b.getAttribute("aria-label"))).toEqual([
      "Browser",
      "Changes, 3 files",
      "Pull request",
      "Console, no errors",
      "Simulator",
      "Hide workspace",
    ]);

    await click(railButton("Changes"));
    expect(document.querySelector('section[aria-label="Git changes"]')).not.toBeNull();
    await click(railButton("Pull request"));
    expect(document.querySelector('section[aria-label="Git requests"]')).not.toBeNull();
    await click(railButton("Console"));
    expect(document.querySelector('section[aria-label="Console"]')).not.toBeNull();
    expect(railButton("Console").getAttribute("aria-pressed")).toBe("true");
    await click(railButton("Browser"));
    expect(document.querySelector('[aria-label="Browser control"]')).not.toBeNull();
  });

  test("leaves Changes and PR off the rail for a thread without a project", async () => {
    await mount(SCRATCH_THREAD);
    await openTab(SCRATCH_THREAD);
    expect(railButtons().map((b) => b.getAttribute("aria-label"))).toEqual([
      "Browser",
      "Console, no errors",
      "Simulator",
      "Hide workspace",
    ]);
    expect(document.body.textContent).toContain("Agent is idle");
  });

  test("hands the browser to the user on Take over and back on Hand back", async () => {
    await mount(BOT_THREAD);
    await openTab(BOT_THREAD);

    await click(buttonNamed("Take over"));
    expect(document.body.textContent).toContain("You're driving");
    expect(document.body.textContent).toContain("You took over");

    await click(buttonNamed("Hand back"));
    expect(document.body.textContent).toContain("Builder is driving");
  });

  test("closes with Escape and reopens with one click on the header toggle", async () => {
    await mount(BOT_THREAD);
    await openTab(BOT_THREAD);

    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(workspace()).toBeNull();

    const toggle = document.querySelector<HTMLButtonElement>('button[aria-label="Show workspace"]');
    if (toggle === null) throw new Error("No workspace toggle");
    await click(toggle);
    expect(workspace()).not.toBeNull();
  });
});
