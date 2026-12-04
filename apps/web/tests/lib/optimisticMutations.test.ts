import { describe, expect, test } from "bun:test";
import type { ProviderSnapshot, ServerPushEvent, Thread } from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import {
  settleThreadOptimistic,
  updateProviderOptimistic,
  updateThreadOptimistic,
} from "@/lib/workspaceLoaders.ts";
import { createInitialWorkspaceState } from "@/lib/workspaceReducer.ts";
import { createWorkspaceStore } from "@/lib/workspaceStore.ts";

const makeThread = (overrides: Partial<Thread> = {}): Thread => ({
  id: ThreadId.make("thread-1"),
  projectId: ProjectId.make("proj-1"),
  projectName: "scuttle",
  title: "Initial title",
  runtime: "local",
  branch: "main",
  cwd: "/workspace/scuttle",
  modelSelection: {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "claude-opus-5-5",
  },
  runtimeMode: "auto",
  interactionMode: "default",
  status: { kind: "idle" },
  createdAt: "2026-11-28T00:00:00.000Z",
  updatedAt: "2026-11-28T00:00:00.000Z",
  ...overrides,
});

const makeProvider = (overrides: Partial<ProviderSnapshot> = {}): ProviderSnapshot => ({
  id: ProviderId.make("claude"),
  kind: "claude",
  name: "Claude Code",
  enabled: true,
  status: "ready",
  binaryPath: "",
  launchArgs: "",
  models: [],
  checkedAt: "2026-11-28T00:00:00.000Z",
  ...overrides,
});

describe("optimistic workspace mutations", () => {
  test("settleThreadOptimistic applies settledAt immediately and rolls back on failure", async () => {
    const store = createWorkspaceStore({
      ...createInitialWorkspaceState(),
      loading: false,
      threads: [makeThread()],
    });
    const pushThread = (thread: Thread) =>
      store.dispatch({ kind: "push", event: { kind: "thread.upserted", thread } });

    let rejectRequest: ((reason?: unknown) => void) | undefined;
    const pending = settleThreadOptimistic({
      store,
      threadId: "thread-1",
      settled: true,
      pushThread,
      run: () =>
        new Promise<Thread>((_, reject) => {
          rejectRequest = reject;
        }),
    });

    expect(store.getState().threads[0]?.settledAt).toBeDefined();
    rejectRequest?.(new Error("network failed"));
    await expect(pending).rejects.toThrow("network failed");
    expect(store.getState().threads[0]?.settledAt).toBeUndefined();
  });

  test("updateThreadOptimistic patches thread immediately and reconciles with server response", async () => {
    const store = createWorkspaceStore({
      ...createInitialWorkspaceState(),
      loading: false,
      threads: [makeThread()],
    });
    const pushThread = (thread: Thread) =>
      store.dispatch({ kind: "push", event: { kind: "thread.upserted", thread } });

    let resolveRequest: ((thread: Thread) => void) | undefined;
    const pending = updateThreadOptimistic({
      store,
      threadId: "thread-1",
      input: { interactionMode: "plan", runtime: "worktree" },
      pushThread,
      run: () =>
        new Promise<Thread>((resolve) => {
          resolveRequest = resolve;
        }),
    });

    expect(store.getState().threads[0]?.interactionMode).toBe("plan");
    expect(store.getState().threads[0]?.runtime).toBe("worktree");

    const serverThread = makeThread({
      interactionMode: "plan",
      runtime: "worktree",
      branch: "feat/worktree",
    });
    resolveRequest?.(serverThread);
    await expect(pending).resolves.toEqual(serverThread);
    expect(store.getState().threads[0]?.branch).toBe("feat/worktree");
  });

  test("updateThreadOptimistic shows a new title at once and restores the old one when the rename fails", async () => {
    const store = createWorkspaceStore({
      ...createInitialWorkspaceState(),
      loading: false,
      threads: [makeThread()],
    });
    const pushThread = (thread: Thread) =>
      store.dispatch({ kind: "push", event: { kind: "thread.upserted", thread } });

    let rejectRequest: ((reason?: unknown) => void) | undefined;
    const pending = updateThreadOptimistic({
      store,
      threadId: "thread-1",
      input: { title: "Renamed" },
      pushThread,
      run: () =>
        new Promise<Thread>((_, reject) => {
          rejectRequest = reject;
        }),
    });

    expect(store.getState().threads[0]?.title).toBe("Renamed");
    expect(store.getState().threads[0]?.updatedAt).toBe("2026-11-28T00:00:00.000Z");
    rejectRequest?.(new Error("rename failed"));
    await expect(pending).rejects.toThrow("rename failed");
    expect(store.getState().threads[0]?.title).toBe("Initial title");
  });

  test("updateProviderOptimistic flips enabled immediately and rolls back on error", async () => {
    const store = createWorkspaceStore({
      ...createInitialWorkspaceState(),
      loading: false,
      providers: [makeProvider({ enabled: true })],
    });
    const dispatchPush = (event: ServerPushEvent) => store.dispatch({ kind: "push", event });

    let rejectRequest: ((reason?: unknown) => void) | undefined;
    const pending = updateProviderOptimistic({
      store,
      providerId: "claude",
      patch: { enabled: false },
      dispatchPush,
      run: () =>
        new Promise<ProviderSnapshot>((_, reject) => {
          rejectRequest = reject;
        }),
    });

    expect(store.getState().providers[0]?.enabled).toBe(false);
    rejectRequest?.(new Error("save failed"));
    await expect(pending).rejects.toThrow("save failed");
    expect(store.getState().providers[0]?.enabled).toBe(true);
  });
});
