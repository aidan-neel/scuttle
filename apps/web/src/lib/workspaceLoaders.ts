import { AgentDelegation, type AgentDetail, DelegationLink } from "@scuttle/contracts";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";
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
