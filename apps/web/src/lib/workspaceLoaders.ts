import {
  AgentDelegation,
  type AgentDetail,
  DelegationLink,
  type ProviderSnapshot,
  type QueuedTurn,
  type SendTurnInput,
  type SendTurnResult,
  type ServerPushEvent,
  type Thread,
  type UpdateProviderConfigInput,
  type UpdateThreadInput,
} from "@scuttle/contracts";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";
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
    const res = await fetch(`${base}${path}`, init);
    if (!res.ok) return null;
    const decoded = decode(await res.json());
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
  dispatchPush({ kind: "turn.upserted", turn: result.turn });
};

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
  const startsTurn =
    input.mode === "steer" || (input.mode === undefined && existing?.thread.status.kind === "idle");
  const optimistic =
    startsTurn && existing !== undefined
      ? createOptimisticTurn({
          threadId: existing.thread.id,
          prompt: input.prompt,
          modelSelection: input.modelSelection ?? existing.thread.modelSelection,
          attachments: input.attachments,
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
  try {
    const result = await send(threadId, input);
    if (result.kind === "queued") dropOptimistic();
    applyResult(threadId, result);
    return result;
  } catch (error) {
    dropOptimistic();
    throw error;
  }
};

export const settleThreadOptimistic = async (params: {
  readonly store: WorkspaceStore;
  readonly threadId: string;
  readonly settled: boolean;
  readonly pushThread: (thread: Thread) => void;
  readonly run: () => Promise<Thread>;
}): Promise<Thread> => {
  const { store, threadId, settled, pushThread, run } = params;
  const previous = store.getState().threads.find((t) => t.id === threadId);
  if (previous !== undefined) {
    const { settledAt: _prevSettled, ...rest } = previous;
    pushThread(settled ? { ...rest, settledAt: new Date().toISOString() } : rest);
  }
  try {
    const thread = await run();
    pushThread(thread);
    return thread;
  } catch (error) {
    if (previous !== undefined) pushThread(previous);
    throw error;
  }
};

export const updateThreadOptimistic = async (params: {
  readonly store: WorkspaceStore;
  readonly threadId: string;
  readonly input: UpdateThreadInput;
  readonly pushThread: (thread: Thread) => void;
  readonly run: () => Promise<Thread>;
}): Promise<Thread> => {
  const { store, threadId, input, pushThread, run } = params;
  const previous = store.getState().threads.find((t) => t.id === threadId);
  if (previous !== undefined) {
    const { compactAtTokens: _prevCompact, ...rest } = previous;
    const nextCompact =
      input.compactAtTokens === null
        ? undefined
        : input.compactAtTokens !== undefined
          ? input.compactAtTokens
          : previous.compactAtTokens;
    pushThread({
      ...rest,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.runtime !== undefined ? { runtime: input.runtime } : {}),
      ...(input.branch !== undefined ? { branch: input.branch } : {}),
      ...(input.modelSelection !== undefined ? { modelSelection: input.modelSelection } : {}),
      ...(input.runtimeMode !== undefined ? { runtimeMode: input.runtimeMode } : {}),
      ...(input.interactionMode !== undefined ? { interactionMode: input.interactionMode } : {}),
      ...(nextCompact !== undefined ? { compactAtTokens: nextCompact } : {}),
    });
  }
  try {
    const thread = await run();
    pushThread(thread);
    return thread;
  } catch (error) {
    if (previous !== undefined) pushThread(previous);
    throw error;
  }
};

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
