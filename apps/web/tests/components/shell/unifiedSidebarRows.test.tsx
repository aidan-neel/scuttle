import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { EnvironmentId } from "@scuttle/contracts";
import { act, type ReactNode, useLayoutEffect, useRef } from "react";
import type { Root } from "react-dom/client";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import {
  createWorkspaceController,
  type WorkspaceController,
} from "../../../src/lib/workspaceController.ts";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import type { UnifiedAgentRow, UnifiedThreadRow } from "../../../src/lib/useFleetThreads.ts";
import { cloudAgent, cloudThread } from "../../support/cloudFleetFixtures.ts";
import { makeAgent, makeThread } from "../../support/workspaceFixtures.ts";

type ThreadListModule = typeof import("../../../src/components/shell/ThreadList.tsx");
type AgentListModule = typeof import("../../../src/components/shell/AgentList.tsx");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);
const FLEET = Bun.resolveSync("../../../src/lib/fleet.tsx", import.meta.dir);
const FLEET_THREADS = Bun.resolveSync("../../../src/lib/useFleetThreads.ts", import.meta.dir);
const ROUTER = Bun.resolveSync("@tanstack/react-router", import.meta.dir);
const LAZY_DIALOGS = Bun.resolveSync(
  "../../../src/components/shell/lazyDialogs.ts",
  import.meta.dir,
);
const ISO_LAYOUT_EFFECT = Bun.resolveSync(
  "@base-ui/utils/useIsoLayoutEffect",
  Bun.resolveSync("@base-ui/react/context-menu", import.meta.dir),
);

const NOW = "2026-12-17T00:00:00.000Z";
const remoteThread = makeThread("remote_1", {
  title: "Remote work",
  updatedAt: NOW,
  status: { kind: "running", startedAt: NOW, phase: "working" },
});
const localThread = makeThread("local_1", { title: "Local work", updatedAt: NOW });
const offlineThread = { ...cloudThread, id: "cloud_1", title: "Offline work", updatedAt: NOW };
const remoteAgent = makeAgent("remote-agent", "remote-thread", { name: "Remote Bot" });
const offlineAgent = { ...cloudAgent, pinned: false, needsAttention: true };
const remoteAgentThread = makeThread("remote-thread", { title: "Remote home", updatedAt: NOW });

const remoteBase = createWorkspaceController({ kind: "local" });
remoteBase.store.dispatch({
  kind: "loaded",
  projects: [],
  threads: [remoteAgentThread],
  providers: [],
  agents: [remoteAgent],
});
const remoteSettle = mock((_threadId: string, _settled: boolean) => Promise.resolve(remoteThread));
const remoteController: WorkspaceController = {
  ...remoteBase,
  actions: { ...remoteBase.actions, settleThread: remoteSettle },
};

const navigate = mock((_options: unknown) => Promise.resolve());
const updateCloudThread = mock((_id: string, input: unknown) => Promise.resolve(input));
const deleteCloudThread = mock((_id: string) => Promise.resolve());
const updateCloudAgent = mock((_id: string, input: unknown) => Promise.resolve(input));
const deleteCloudAgent = mock((_id: string) => Promise.resolve());
const settleThread = mock((_id: string, _settled: boolean) => Promise.resolve(localThread));
const onSettled = mock(() => undefined);

let threadRows: ReadonlyArray<UnifiedThreadRow> = [
  {
    kind: "live",
    location: "local",
    thread: localThread,
    controller: remoteBase,
    environment: null,
    hostName: null,
    online: true,
  },
  {
    kind: "live",
    location: "remote",
    thread: remoteThread,
    controller: remoteController,
    environment: { id: EnvironmentId.make("env_build"), name: "Build Box" },
    hostName: "Build Box",
    online: true,
  },
  {
    kind: "cloud",
    thread: offlineThread,
    environment: { id: EnvironmentId.make("env_sleep"), name: "Studio Mac" },
    hostName: "Studio Mac",
    hostState: "offline",
    online: false,
  },
];
let agentRows: ReadonlyArray<UnifiedAgentRow> = [
  {
    kind: "live",
    location: "remote",
    agent: remoteAgent,
    controller: remoteController,
    environment: { id: EnvironmentId.make("env_build"), name: "Build Box" },
    hostName: "Build Box",
    online: true,
  },
  {
    kind: "cloud",
    agent: offlineAgent,
    environment: { id: EnvironmentId.make("env_sleep"), name: "Studio Mac" },
    hostName: "Studio Mac",
    hostState: "offline",
    online: false,
  },
];
let fleet = {
  cloud: {
    cloudAgents: [offlineAgent],
    cloudThreads: [offlineThread],
    updateCloudThread,
    deleteCloudThread,
    updateCloudAgent,
    deleteCloudAgent,
  },
  hasMultipleEnvironments: true,
  machines: [],
  selfId: null,
  local: null,
  remotes: new Map(),
  loading: false,
  error: null,
  refreshFleet: () => undefined,
};
const state: WorkspaceState = { ...createInitialWorkspaceState(), loading: false };
const workspaceActions = {
  settleThread,
  organizeThread: mock(() => Promise.resolve(localThread)),
  renameThread: mock(() => Promise.resolve(localThread)),
  deleteThread: mock(() => Promise.resolve()),
  interruptTurn: mock(() => Promise.resolve()),
  loadDelegationLinks: mock(() => Promise.resolve([])),
  loadThreadDetail: mock(() => Promise.resolve({ thread: localThread, turns: [] })),
  deleteAgent: mock(() => Promise.resolve()),
  updateAgent: mock(() => Promise.resolve(remoteAgent)),
  loadAgentDetail: mock(() => Promise.resolve()),
};

let originals: Array<readonly [string, object]> = [];
let client: typeof import("react-dom/client");
let threadList: ThreadListModule;
let agentList: AgentListModule;
let root: Root | null = null;

beforeAll(async () => {
  const workspace = { ...(await import(WORKSPACE)) };
  const fleetMod = { ...(await import(FLEET)) };
  const fleetThreads = { ...(await import(FLEET_THREADS)) };
  const router = { ...(await import(ROUTER)) };
  const lazyDialogs = { ...(await import(LAZY_DIALOGS)) };
  const isoLayoutEffect = { ...(await import(ISO_LAYOUT_EFFECT)) };
  originals = [
    [WORKSPACE, workspace],
    [FLEET, fleetMod],
    [FLEET_THREADS, fleetThreads],
    [ROUTER, router],
    [LAZY_DIALOGS, lazyDialogs],
    [ISO_LAYOUT_EFFECT, isoLayoutEffect],
  ];
  await mock.module(ISO_LAYOUT_EFFECT, () => ({ useIsoLayoutEffect: useLayoutEffect }));
  await mock.module(FLEET, () => ({
    ...fleetMod,
    useFleet: () => fleet,
  }));
  await mock.module(FLEET_THREADS, () => ({
    ...fleetThreads,
    useUnifiedThreads: () => ({ rows: threadRows, loading: false, failed: false }),
    useUnifiedAgents: () => ({ rows: agentRows, loading: false }),
  }));
  const StubMoveDialog = Object.assign(
    ({ subject }: { readonly subject: unknown }) => (
      <div data-move-subject={JSON.stringify(subject)} />
    ),
    { preload: () => Promise.resolve() },
  );
  await mock.module(LAZY_DIALOGS, () => ({
    ...lazyDialogs,
    LazyMoveEnvironmentDialog: StubMoveDialog,
  }));
  await mock.module(WORKSPACE, () => ({
    ...workspace,
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) => selector(state),
    useWorkspaceActions: () => workspaceActions,
  }));
  await mock.module(ROUTER, () => ({
    ...router,
    useNavigate: () => navigate,
    useRouterState: <T,>({ select }: { select: (s: { location: { pathname: string } }) => T }) =>
      select({ location: { pathname: "/" } }),
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  threadList = await import("../../../src/components/shell/ThreadList.tsx");
  agentList = await import("../../../src/components/shell/AgentList.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  navigate.mockClear();
  onSettled.mockClear();
  updateCloudThread.mockClear();
  deleteCloudThread.mockClear();
  updateCloudAgent.mockClear();
  deleteCloudAgent.mockClear();
  settleThread.mockClear();
  remoteSettle.mockClear();
  fleet = { ...fleet, hasMultipleEnvironments: true };
});

afterAll(async () => {
  for (const [path, original] of originals) {
    await mock.module(path, () => original);
  }
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

function ThreadsHarness() {
  const scrollRef = useRef<HTMLElement | null>(null);
  const newThreadRef = useRef<HTMLButtonElement | null>(null);

  return (
    <nav ref={scrollRef}>
      <threadList.ThreadList
        filterProjectId={null}
        onFilterChange={() => undefined}
        onNewThread={() => undefined}
        onSettled={onSettled}
        scrollRef={scrollRef}
        newThreadRef={newThreadRef}
      />
    </nav>
  );
}

async function render(node: ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () => root?.render(node));
  return host;
}

async function rerender(node: ReactNode) {
  await act(async () => root?.render(node));
}

const wait = () => act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
const rowOf = (host: HTMLElement, id: string) =>
  host.querySelector<HTMLElement>(`li[data-thread-id="${id}"]`);

describe("unified sidebar rows", () => {
  test("shows host indicators for remote and offline threads only with multiple machines", async () => {
    const host = await render(<ThreadsHarness />);
    const local = rowOf(host, "local_1");
    const remote = rowOf(host, "remote_1");
    const offline = rowOf(host, "cloud_1");
    if (local === null || remote === null || offline === null) throw new Error("Missing rows");

    expect(local.querySelector("[data-host-label]")).toBeNull();
    const onlineLabel = remote.querySelector('[data-host-label="online"]');
    expect(onlineLabel?.textContent).toBe("Build Box");
    expect(onlineLabel?.querySelector("svg")).toBeNull();
    const cueIcon = remote.querySelector('[aria-label="Running"]');
    const age = remote.querySelector("span.tabular-nums");
    if (onlineLabel === null || cueIcon === null || age === null) throw new Error("Missing cue");
    expect(onlineLabel.compareDocumentPosition(cueIcon) & 4).toBe(4);
    expect(cueIcon.compareDocumentPosition(age) & 4).toBe(4);
    const offlineLabel = offline.querySelector('[data-host-label="offline"]');
    expect(offlineLabel?.textContent).toBe("Studio Mac");
    expect(offlineLabel?.querySelector("svg")).not.toBeNull();
    expect(offlineLabel?.className).not.toContain("attention");

    fleet = { ...fleet, hasMultipleEnvironments: false };
    await rerender(<ThreadsHarness />);
    expect(host.querySelectorAll("[data-host-label]")).toHaveLength(0);
  });

  test("dispatches live remote and offline cloud thread actions to their targets", async () => {
    const host = await render(<ThreadsHarness />);

    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="Settle Remote work"]')?.click();
    });
    expect(remoteSettle).toHaveBeenCalledWith("remote_1", true);

    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="Settle Offline work"]')?.click();
    });
    expect(updateCloudThread).toHaveBeenCalledWith("cloud_1", {
      settledAt: expect.any(String),
    });
    expect(onSettled).toHaveBeenCalledWith({ id: "cloud_1", title: "Offline work" });

    const options = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Offline work options"]',
    );
    await act(async () => options?.click());
    await wait();
    const pin = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (item) => item.textContent === "Pin thread",
    );
    await act(async () => pin?.click());
    expect(updateCloudThread).toHaveBeenCalledWith("cloud_1", { pinnedAt: expect.any(String) });
  });

  test("opens Move to environment for an offline cloud thread with the cloud-thread subject", async () => {
    const host = await render(<ThreadsHarness />);
    const options = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Offline work options"]',
    );
    await act(async () => options?.click());
    await wait();
    const move = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (item) => item.textContent === "Move to environment…",
    );
    await act(async () => move?.click());
    await wait();
    const subject = document.querySelector<HTMLElement>("[data-move-subject]");
    expect(subject?.dataset.moveSubject).toContain('"kind":"cloud-thread"');
    expect(subject?.dataset.moveSubject).toContain('"id":"cloud_1"');
  });

  test("hides Move to environment on a single-machine account", async () => {
    fleet = { ...fleet, hasMultipleEnvironments: false };
    const host = await render(<ThreadsHarness />);
    const options = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Offline work options"]',
    );
    await act(async () => options?.click());
    await wait();
    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items.some((item) => item.textContent === "Move to environment…")).toBe(false);
  });

  test("renders cloud agents with host labels and wires cloud agent actions", async () => {
    const host = await render(
      <agentList.AgentList
        filterProjectId={null}
        onFilterChange={() => undefined}
        onCreateAgent={() => undefined}
      />,
    );
    const remoteRow = host.querySelector<HTMLElement>('[data-agent-row="remote-agent"]');
    const cloudRow = host.querySelector<HTMLElement>('[data-agent-row="agent_1"]');
    if (remoteRow === null || cloudRow === null) throw new Error("Missing agent rows");
    expect(remoteRow.querySelector('[data-host-label="online"]')?.textContent).toBe("Build Box");
    const offlineLabel = cloudRow.querySelector('[data-host-label="offline"]');
    expect(offlineLabel?.textContent).toBe("Studio Mac");
    expect(offlineLabel?.querySelector("svg")).not.toBeNull();
    expect(offlineLabel?.className).not.toContain("attention");

    await act(async () => {
      cloudRow.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 8, clientY: 8 }),
      );
    });
    await wait();
    const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    await act(async () =>
      items()
        .find((item) => item.textContent === "Pin")
        ?.click(),
    );
    expect(updateCloudAgent).toHaveBeenCalledWith("agent_1", { pinned: true });

    await act(async () => {
      cloudRow.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 8, clientY: 8 }),
      );
    });
    await wait();
    await act(async () =>
      items()
        .find((item) => item.textContent === "Clear attention")
        ?.click(),
    );
    expect(updateCloudAgent).toHaveBeenCalledWith("agent_1", { needsAttention: false });

    await act(async () => {
      cloudRow.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 8, clientY: 8 }),
      );
    });
    await wait();
    await act(async () =>
      items()
        .find((item) => item.textContent === "Move to environment…")
        ?.click(),
    );
    await wait();
    const subject = document.querySelector<HTMLElement>("[data-move-subject]");
    expect(subject?.dataset.moveSubject).toContain('"kind":"cloud-agent"');
    expect(subject?.dataset.moveSubject).toContain('"id":"agent_1"');
  });
});
