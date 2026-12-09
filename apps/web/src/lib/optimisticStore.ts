import type { Agent, ServerPushEvent, Thread } from "@scuttle/contracts";
import { createOverlayEngine, type OverlayEngine } from "./optimisticOverlay.ts";
import type { Action } from "./workspaceReducer.ts";
import type { WorkspaceStore } from "./workspaceStore.ts";

export interface Optimism {
  readonly threads: OverlayEngine<Thread>;
  readonly agents: OverlayEngine<Agent>;
}

const registry = new WeakMap<WorkspaceStore, Optimism>();

const createOptimism = (raw: WorkspaceStore): Optimism => ({
  threads: createOverlayEngine<Thread>({
    id: (thread) => thread.id,
    version: (thread) => thread.updatedAt,
    show: (thread) => raw.dispatch({ kind: "push", event: { kind: "thread.upserted", thread } }),
    hide: (threadId) => raw.dispatch({ kind: "threadHidden", threadId }),
  }),
  agents: createOverlayEngine<Agent>({
    id: (agent) => agent.id,
    version: (agent) => agent.updatedAt,
    show: (agent) => raw.dispatch({ kind: "push", event: { kind: "agent.upserted", agent } }),
  }),
});

/** The overlay engines of a store; a store `withOptimism` did not wrap gets engines of its own. */
export const optimismFor = (store: WorkspaceStore): Optimism => {
  const existing = registry.get(store);
  if (existing !== undefined) return existing;
  const optimism = createOptimism(store);
  registry.set(store, optimism);
  return optimism;
};

const kept = <T>(value: T | null): T[] => (value === null ? [] : [value]);

const filterEvent = (optimism: Optimism, event: ServerPushEvent): ServerPushEvent | null => {
  switch (event.kind) {
    case "thread.upserted": {
      const thread = optimism.threads.observe(event.thread);
      return thread === null ? null : thread === event.thread ? event : { ...event, thread };
    }
    case "thread.deleted":
      optimism.threads.observeDeleted(event.threadId);
      return event;
    case "agent.upserted": {
      const agent = optimism.agents.observe(event.agent) ?? event.agent;
      return agent === event.agent ? event : { ...event, agent };
    }
    case "agent.deleted":
      optimism.agents.observeDeleted(event.agentId);
      return event;
    default:
      return event;
  }
};

const filterAction = (optimism: Optimism, action: Action): Action | null => {
  if (optimism.threads.isEmpty() && optimism.agents.isEmpty()) return action;
  switch (action.kind) {
    case "push": {
      const event = filterEvent(optimism, action.event);
      return event === null ? null : event === action.event ? action : { ...action, event };
    }
    case "pushBatch":
      return { ...action, events: action.events.flatMap((e) => kept(filterEvent(optimism, e))) };
    case "loaded":
      return {
        ...action,
        threads: action.threads.flatMap((thread) => kept(optimism.threads.observe(thread))),
        agents: action.agents.map((agent) => optimism.agents.observe(agent) ?? agent),
      };
    case "threadDetailLoaded": {
      const thread = optimism.threads.observe(action.detail.thread);
      return thread === null ? null : { ...action, detail: { ...action.detail, thread } };
    }
    case "agentDetailLoaded": {
      const { agent, primaryThread } = action.detail;
      const thread = optimism.threads.observe(primaryThread.thread) ?? primaryThread.thread;
      return {
        ...action,
        detail: {
          ...action.detail,
          agent: optimism.agents.observe(agent) ?? agent,
          primaryThread: { ...primaryThread, thread },
        },
      };
    }
    default:
      return action;
  }
};

/**
 * Wraps the store so every server copy of a thread or agent passes through its optimistic
 * overlays: a pending edit stays on screen when an older copy arrives, and a thread being deleted
 * stays hidden. The overlays themselves render through the unwrapped store.
 */
export const withOptimism = (raw: WorkspaceStore): WorkspaceStore => {
  const optimism = optimismFor(raw);
  const store: WorkspaceStore = {
    ...raw,
    dispatch: (action) => {
      const next = filterAction(optimism, action);
      if (next !== null) raw.dispatch(next);
    },
  };
  registry.set(store, optimism);
  return store;
};
