import type { ScuttleApiClient } from "@scuttle/client-runtime";
import type { ProjectId } from "@scuttle/shared/ids";
import { omitUndefined } from "@scuttle/shared/object";
import { PENDING_PROJECT_ID } from "@/components/thread/pendingThread.ts";
import {
  AgentDelegation,
  type AgentDetail,
  DelegationLink,
  type ProviderSnapshot,
  type QueuedTurn,
  type SendTurnInput,
  type SendTurnResult,
  type OrganizeThreadInput,
  type ServerPushEvent,
  type Thread,
  type UpdateProviderConfigInput,
  type UpdateThreadInput,
} from "@scuttle/contracts";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Patch } from "./optimisticOverlay.ts";
import { optimismFor } from "./optimisticStore.ts";
import { createOptimisticTurn, removeOptimisticTurn } from "./threadDetailReducer.ts";
import type { WorkspaceState } from "./workspaceReducer.ts";
import type { WorkspaceStore } from "./workspaceStore.ts";
import type { LoadOptions } from "./workspaceTypes.ts";

function lazyDecodeOption<A>(schema: Schema.Decoder<A>): (input: unknown) => Option.Option<A> {
  let fn: ((input: unknown) => Option.Option<A>) | undefined;
  return (input) => {
    if (fn === undefined) fn = Schema.decodeUnknownOption(schema);
    return fn(input);
  };
}

export const decodeDelegationLinks = lazyDecodeOption(Schema.Array(DelegationLink));
export const decodeThreadDelegations = lazyDecodeOption(Schema.Array(AgentDelegation));
export const decodeDelegation = lazyDecodeOption(AgentDelegation);

export async function fetchDecodedJson<A>(
  resolveBaseUrl: () => Promise<string>,
  path: string,
  decode: (input: unknown) => Option.Option<A>,
  init?: RequestInit,
): Promise<A | null> {
  try {
    const base = await resolveBaseUrl();
    const response = await fetch(`${base}${path}`, init);
    if (!response.ok) return null;
    const decoded = decode(await response.json());
    return decoded._tag === "Some" ? decoded.value : null;
  } catch {
    return null;
  }
}

export const getCachedAgentDetail = (
  state: WorkspaceState,
  agentId: string,
): AgentDetail | undefined => {
  const agent = state.agents.find((candidate) => candidate.id === agentId);
  const work = state.agentWork[agentId];
  const primaryThread = agent ? state.threadDetails[agent.primaryThreadId] : undefined;
  if (
    !agent ||
    !work ||
    !primaryThread ||
    state.agentWorkEpochs[agentId] !== state.syncEpoch ||
    state.threadDetailEpochs[agent.primaryThreadId] !== state.syncEpoch
  ) {
    return undefined;
  }
  return { agent, primaryThread, ...work };
};

export const createCachedLoader = <T, K extends string = string>(
  store: WorkspaceStore,
  getCached: (state: WorkspaceState, key: K) => T | undefined,
  run: (key: K, startEpoch: number) => Promise<T>,
) => {
  const inFlight = new Map<string, Promise<T>>();
  return (key: K, options?: LoadOptions): Promise<T> => {
    const state = store.getState();
    const startEpoch = state.syncEpoch;
    const force = options?.force === true;
    if (!force) {
      const cached = getCached(state, key);
      if (cached !== undefined) return Promise.resolve(cached);
    }
    const inflightKey = `${startEpoch}:${key}`;
    const existing = !force ? inFlight.get(inflightKey) : undefined;
    if (existing !== undefined) return existing;
    const promise = run(key, startEpoch).finally(() => {
      if (inFlight.get(inflightKey) === promise) inFlight.delete(inflightKey);
    });
    inFlight.set(inflightKey, promise);
    return promise;
  };
};

const BRANCH_CACHE_TTL_MS = 30_000;

export const createBranchLoader = (store: WorkspaceStore, getApi: () => ScuttleApiClient) => {
  const branchCacheMeta = new Map<
    string,
    { readonly syncEpoch: number; readonly fetchedAt: number }
  >();
  const load = createCachedLoader(
    store,
    (s, projectId: ProjectId) => {
      if (projectId === PENDING_PROJECT_ID) return [];
      const meta = branchCacheMeta.get(projectId);
      if (
        meta === undefined ||
        meta.syncEpoch !== s.syncEpoch ||
        Date.now() - meta.fetchedAt >= BRANCH_CACHE_TTL_MS
      ) {
        return undefined;
      }
      return s.branchesByProject[projectId];
    },
    async (projectId, startEpoch) => {
      const branches = await getApi().listBranches(projectId);
      const current = store.getState();
      if (current.syncEpoch === startEpoch && current.projects.some((p) => p.id === projectId)) {
        branchCacheMeta.set(projectId, { syncEpoch: startEpoch, fetchedAt: Date.now() });
        store.dispatch({ kind: "branchesLoaded", projectId, branches });
      }
      return branches;
    },
  );
  return { load, invalidate: (projectId: string) => branchCacheMeta.delete(projectId) };
};

export const replaceThreadQueue = (
  store: WorkspaceStore,
  dispatchPush: (event: ServerPushEvent) => void,
  threadId: string,
  update: (queued: ReadonlyArray<QueuedTurn>) => ReadonlyArray<QueuedTurn>,
) => {
  const detail = store.getState().threadDetails[threadId];
  if (detail === undefined) return;
  dispatchPush({
    kind: "queue.updated",
    threadId: detail.thread.id,
    queuedTurns: update(detail.queuedTurns ?? []),
  });
};

export const applySendTurnResult = (
  store: WorkspaceStore,
  dispatchPush: (event: ServerPushEvent) => void,
  threadId: string,
  result: SendTurnResult,
) => {
  if (result.kind === "queued") {
    const item = result.queuedTurn;
    replaceThreadQueue(store, dispatchPush, threadId, (queued) => [
      ...queued.filter((q) => q.id !== item.id),
      item,
    ]);
    return;
  }
  // The POST returns the starting snapshot, even if the WebSocket already delivered the reply.
  const turns = store.getState().threadDetails[threadId]?.turns;
  if (result.turn.status === "running" && turns?.some((turn) => turn.id === result.turn.id)) return;
  dispatchPush({ kind: "turn.upserted", turn: result.turn });
};

let sendTurnCounter = 0;

/** Shows the user's turn and a running thread at once; both roll back if the send fails. */
export const sendTurnWithOptimism = async (params: {
  readonly store: WorkspaceStore;
  readonly threadId: string;
  readonly input: SendTurnInput;
  readonly dispatchPush: (event: ServerPushEvent) => void;
  readonly applyResult: (threadId: string, result: SendTurnResult) => void;
  readonly send: (threadId: string, input: SendTurnInput) => Promise<SendTurnResult>;
}): Promise<SendTurnResult> => {
  const { store, threadId, input, dispatchPush, applyResult, send } = params;
  const existing = store.getState().threadDetails[threadId];
  const optimistic =
    input.mode !== "queue" && existing !== undefined
      ? createOptimisticTurn({
          threadId: existing.thread.id,
          prompt: input.prompt,
          modelSelection: input.modelSelection ?? existing.thread.modelSelection,
          attachments: input.attachments,
          promptChips: input.promptChips,
        })
      : null;
  if (optimistic !== null) {
    dispatchPush({ kind: "turn.upserted", turn: optimistic });
  }
  const dropOptimistic = () => {
    const current = store.getState().threadDetails[threadId];
    if (optimistic === null || current === undefined) return;
    store.dispatch({
      kind: "threadDetailLoaded",
      detail: removeOptimisticTurn(current, optimistic.id),
    });
  };
  const sending = send(threadId, input);
  if (optimistic !== null && existing?.thread.status.kind !== "running") {
    sendTurnCounter += 1;
    const running = { kind: "running", startedAt: now(), phase: "thinking" } as const;
    void writeThreadOptimistic({
      store,
      threadId,
      patch: { status: running },
      run: () => sending.then(() => null),
      lane: `send:${sendTurnCounter}`,
    }).catch(() => undefined);
  }
  try {
    const result = await sending;
    if (result.kind === "queued") dropOptimistic();
    applyResult(threadId, result);
    return result;
  } catch (error) {
    dropOptimistic();
    throw error;
  }
};

/**
 * Shows `patch` on the thread at once and sends `run`. Rollback is per field: a failure retires only
 * this write's overlay, so the thread falls back to its newest server copy, pushes included.
 */
export const writeThreadOptimistic = (params: {
  readonly store: WorkspaceStore;
  readonly threadId: string;
  readonly patch: Patch<Thread>;
  readonly run: () => Promise<Thread | null>;
  readonly lane?: string;
}): Promise<Thread> => {
  const { store, threadId, patch, run, lane } = params;
  const current = store.getState().threads.find((thread) => thread.id === threadId);
  if (current === undefined) {
    return run().then((thread) => {
      if (thread === null) throw new Error("The thread is no longer in the workspace.");
      store.dispatch({ kind: "push", event: { kind: "thread.upserted", thread } });
      return thread;
    });
  }

  return optimismFor(store).threads.write(current, patch, run, lane === undefined ? {} : { lane });
};

const now = () => new Date().toISOString();

const stamp = (on: boolean) => (on ? now() : undefined);

/** What a triage action changes on the thread, ahead of the server's answer. */
export const organizePatch = (input: OrganizeThreadInput): Patch<Thread> => {
  switch (input.action) {
    case "pin":
    case "unpin":
      return { pinnedAt: stamp(input.action === "pin") };
    case "snooze":
      return { snoozedUntil: input.snoozedUntil };
    case "unsnooze":
      return { snoozedUntil: undefined };
    case "settle":
    case "unsettle":
      return { settledAt: stamp(input.action === "settle") };
    case "archive":
    case "unarchive":
      return { archivedAt: stamp(input.action === "archive") };
    case "mark_unread":
    case "mark_read":
      return { unreadAt: stamp(input.action === "mark_unread") };
  }
};

export const settleThreadOptimistic = (params: {
  readonly store: WorkspaceStore;
  readonly threadId: string;
  readonly settled: boolean;
  readonly pushThread: (thread: Thread) => void;
  readonly run: () => Promise<Thread>;
}): Promise<Thread> =>
  writeThreadOptimistic({
    ...params,
    patch: organizePatch({ action: params.settled ? "settle" : "unsettle" }),
  });

/** The thread fields an update changes, worktree path included, ahead of the server's answer. */
export const updateThreadPatch = (input: UpdateThreadInput): Patch<Thread> => {
  const leavesWorktree = input.runtime === "local" && input.worktreePath === undefined;
  return {
    ...omitUndefined({
      title: input.title,
      runtime: input.runtime,
      branch: input.branch,
      modelSelection: input.modelSelection,
      runtimeMode: input.runtimeMode,
      interactionMode: input.interactionMode,
      worktreePath: input.worktreePath,
    }),
    ...(leavesWorktree ? { worktreePath: undefined } : {}),
    ...(input.compactAtTokens === undefined
      ? {}
      : { compactAtTokens: input.compactAtTokens ?? undefined }),
  };
};

export const updateThreadOptimistic = (params: {
  readonly store: WorkspaceStore;
  readonly threadId: string;
  readonly input: UpdateThreadInput;
  readonly pushThread: (thread: Thread) => void;
  readonly run: () => Promise<Thread>;
}): Promise<Thread> => writeThreadOptimistic({ ...params, patch: updateThreadPatch(params.input) });

export const updateProviderOptimistic = async (params: {
  readonly store: WorkspaceStore;
  readonly providerId: string;
  readonly patch: UpdateProviderConfigInput;
  readonly dispatchPush: (event: ServerPushEvent) => void;
  readonly run: () => Promise<ProviderSnapshot>;
}): Promise<ProviderSnapshot> => {
  const { store, providerId, patch, dispatchPush, run } = params;
  const previous = store.getState().providers.find((p) => p.id === providerId);
  if (previous !== undefined && patch.enabled !== undefined) {
    dispatchPush({ kind: "provider.updated", provider: { ...previous, enabled: patch.enabled } });
  }
  try {
    const provider = await run();
    dispatchPush({ kind: "provider.updated", provider });
    return provider;
  } catch (error) {
    if (previous !== undefined && patch.enabled !== undefined) {
      dispatchPush({ kind: "provider.updated", provider: previous });
    }
    throw error;
  }
};
