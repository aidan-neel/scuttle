import type { WsSupervisorHandle } from "@scuttle/client-runtime";
import type { SubscribeFilter } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import type { WorkspaceStore } from "./workspaceStore.ts";

interface WatchedLoad {
  /** Settles once the server streams the thread, so a snapshot read afterwards misses nothing. */
  readonly ready: Promise<void>;
  readonly release: () => void;
}

const filterKey = (filter: SubscribeFilter): string =>
  filter.kind === "all" ? filter.kind : filter.threadIds.join("\n");

/**
 * Asks the server to stream text and activities only for the threads whose detail is loaded or
 * loading. Every other thread still sends its status, turns and approvals.
 */
export const createWatchedThreads = (store: WorkspaceStore) => {
  const loads = new Set<{ readonly threadId: string | undefined }>();
  let supervisor: Pick<WsSupervisorHandle, "subscribe"> | null = null;
  let unsubscribeStore: (() => void) | null = null;
  let sentKey: string | null = null;
  let acknowledged: Promise<void> = Promise.resolve();
  let seenDetails = store.getState().threadDetails;

  const currentFilter = (): SubscribeFilter => {
    const ids = new Set(Object.keys(seenDetails));
    for (const { threadId } of loads) {
      if (threadId === undefined) return { kind: "all" };
      ids.add(threadId);
    }
    return { kind: "watching", threadIds: [...ids].sort().map((id) => ThreadId.make(id)) };
  };

  const sync = (): Promise<void> => {
    if (supervisor === null) return Promise.resolve();
    seenDetails = store.getState().threadDetails;
    const filter = currentFilter();
    const key = filterKey(filter);
    if (key !== sentKey) {
      sentKey = key;
      acknowledged = supervisor.subscribe(filter);
    }
    return acknowledged;
  };

  return {
    connect: (next: Pick<WsSupervisorHandle, "subscribe">) => {
      supervisor = next;
      sentKey = null;
      void sync();
      unsubscribeStore = store.subscribe(() => {
        if (store.getState().threadDetails !== seenDetails) void sync();
      });
    },
    disconnect: () => {
      unsubscribeStore?.();
      unsubscribeStore = null;
      supervisor = null;
    },
    /** Pass `undefined` when the thread is not known yet; everything streams until release. */
    load: (threadId: string | undefined): WatchedLoad => {
      const load = { threadId };
      loads.add(load);

      return {
        ready: sync(),
        release: () => {
          loads.delete(load);
          void sync();
        },
      };
    },
  };
};
