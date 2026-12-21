import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { ProjectId } from "@scuttle/shared/ids";
import { MotionGlobalConfig } from "motion/react";
import { act, Profiler, useSyncExternalStore } from "react";
import type { Root } from "react-dom/client";
import type { WorkspaceState } from "../../../src/lib/workspace.tsx";
import { createInitialWorkspaceState } from "../../../src/lib/workspaceReducer.ts";
import { linkOf, makeAgent, makeDelegation, makeThread } from "../../support/workspaceFixtures.ts";

type ClientModule = typeof import("react-dom/client");
type HoverCardsModule = typeof import("../../../src/components/thread/EntityHoverCards.tsx");
type ScopeModule = typeof import("../../../src/components/thread/entityScope.ts");

const WORKSPACE = Bun.resolveSync("../../../src/lib/workspace.tsx", import.meta.dir);

const listeners = new Set<() => void>();
let state: WorkspaceState = createInitialWorkspaceState();

const setState = (next: WorkspaceState) => {
  state = next;
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

let originals: { workspace: object };
let client: ClientModule;
let hoverCards: HoverCardsModule;
let scope: ScopeModule;
let root: Root | null = null;

beforeAll(async () => {
  originals = { workspace: { ...(await import(WORKSPACE)) } };
  await mock.module(WORKSPACE, () => ({
    ...originals.workspace,
    useWorkspaceSelector: <T,>(selector: (s: WorkspaceState) => T) =>
      useSyncExternalStore(
        subscribe,
        () => selector(state),
        () => selector(state),
      ),
  }));
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  scope = await import("../../../src/components/thread/entityScope.ts");
  hoverCards = await import("../../../src/components/thread/EntityHoverCards.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  listeners.clear();
  document.body.innerHTML = "";
});

afterAll(async () => {
  await mock.module(WORKSPACE, () => originals.workspace);
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const PROJECT = ProjectId.make("proj-1");

const seedState = (): WorkspaceState => ({
  ...createInitialWorkspaceState(),
  loading: false,
  agents: [makeAgent("a1", "t-a1", { projectId: PROJECT })],
  threads: [makeThread("w1"), makeThread("w2"), makeThread("w3")],
  delegationLinks: [linkOf(makeDelegation("d1", { childThreadId: makeThread("w1").id }))],
});

const rotateThreads = (threads: WorkspaceState["threads"]) => [
  ...threads.slice(1),
  ...threads.slice(0, 1),
];

describe("linkified lines in different project scopes", () => {
  test("settle after mount and ignore thread reordering instead of re-rendering forever", async () => {
    state = seedState();
    const commits = { scoped: 0, global: 0 };
    const container = document.createElement("div");
    document.body.append(container);
    root = client.createRoot(container);
    await act(async () => {
      root?.render(
        <>
          <scope.BareKeyProjectContext value={PROJECT}>
            <Profiler id="scoped" onRender={() => (commits.scoped += 1)}>
              <p>{hoverCards.renderEntityText("Ask SCUT-7 about it", "scoped")}</p>
            </Profiler>
          </scope.BareKeyProjectContext>
          <scope.BareKeyProjectContext value={null}>
            <Profiler id="global" onRender={() => (commits.global += 1)}>
              <p>{hoverCards.renderEntityText("Ask SCUT-7 about it", "global")}</p>
            </Profiler>
          </scope.BareKeyProjectContext>
        </>,
      );
    });
    expect(commits.scoped).toBeLessThanOrEqual(2);
    expect(commits.global).toBeLessThanOrEqual(2);

    const afterMount = { ...commits };
    for (let round = 0; round < 5; round += 1) {
      await act(async () => {
        setState({ ...state, threads: rotateThreads(state.threads) });
      });
    }
    expect(commits).toEqual(afterMount);
    expect(container.textContent).toBe("Ask SCUT-7 about itAsk SCUT-7 about it");
  });
});

test("a thread PR opens details in place and Escape closes them", async () => {
  state = seedState();
  const { CrewRailLayout } = await import("../../../src/components/thread/crew/CrewRailLayout.tsx");
  const url = "https://github.com/octo/example/pull/73";
  const api = Bun.resolveSync("../../../src/lib/platformEvents.ts", import.meta.dir);
  const original = { ...(await import(api)) };
  await mock.module(api, () => ({
    ...original,
    getPlatformApi: async () => ({
      readPr: async () => ({
        title: "Keep the thread visible",
        state: "merged",
        headBranch: "feat/sheet",
        baseBranch: "main",
        passedChecks: 2,
        failedChecks: 0,
        pendingChecks: 0,
      }),
    }),
  }));
  MotionGlobalConfig.skipAnimations = true;
  try {
    const container = document.createElement("div");
    document.body.append(container);
    root = client.createRoot(container);
    await act(async () =>
      root?.render(
        <CrewRailLayout thread={makeThread("w1")} headerMenu={null}>
          <scope.BareKeyProjectContext value={PROJECT}>
            <p>{hoverCards.renderEntityText(url, "pr")}</p>
          </scope.BareKeyProjectContext>
          <textarea data-composer-input="" />
        </CrewRailLayout>,
      ),
    );
    const link = container.querySelector("a");
    if (!link) throw new Error("Missing PR link");
    await act(async () => link.click());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    const panel = container.querySelector(
      "[data-crew-rail-area] > section + [data-crew-rail-slot] aside",
    );
    expect(container.querySelector("section [data-composer-input]")).not.toBeNull();
    panel?.querySelector("button")?.focus();
    expect(panel?.textContent).toContain("Keep the thread visible");
    expect(panel?.textContent).toContain("Merged");
    await act(async () => {
      panel?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    for (let i = 0; i < 60 && panel?.isConnected; i++)
      await act(async () => {
        await Bun.sleep(20);
      });
    expect(panel?.isConnected).toBe(false);
    expect(document.activeElement === link).toBe(true);
  } finally {
    MotionGlobalConfig.skipAnimations = false;
    await mock.module(api, () => original);
  }
});
