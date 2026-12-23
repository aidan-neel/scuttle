import { describeApiError } from "@scuttle/client-runtime";
import type { ScheduledTask, ScheduledTaskRun } from "@scuttle/contracts";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  getPlatformApi,
  subscribePlatformEvents,
  usePlatformEvents,
} from "@/lib/platformEvents.ts";
import { perWorkspace, useWorkspaceTarget } from "@/lib/workspaceScope.ts";

type State =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "loaded"; tasks: readonly ScheduledTask[] };
const schedules = perWorkspace((target) => {
  let state: State = { kind: "loading" };
  let revision = 0;
  const listeners = new Set<() => void>();
  const publish = (value: State) => {
    state = value;
    for (const notify of listeners) notify();
  };
  const refresh = async () => {
    const token = ++revision;
    try {
      const tasks = await (await getPlatformApi(target)).listScheduledTasks();
      if (token === revision) publish({ kind: "loaded", tasks: tasks.filter((t) => t.automation) });
    } catch (e) {
      if (token === revision)
        publish({ kind: "error", message: describeApiError(e, "Could not load automations.") });
    }
  };
  let stop: (() => void) | undefined;
  return {
    read: () => state,
    refresh,
    subscribe: (notify: () => void) => {
      listeners.add(notify);
      if (listeners.size === 1) {
        stop = subscribePlatformEvents((event) => {
          if (event.kind === "schedule.updated" || event.kind === "schedule.deleted")
            void refresh();
        }, target);
        void refresh();
      }
      return () => {
        listeners.delete(notify);
        if (!listeners.size) stop?.();
      };
    },
  };
});
export function useAutomations(target?: Parameters<typeof schedules>[0]) {
  const local = useWorkspaceTarget();
  const store = schedules(target ?? local);
  const state = useSyncExternalStore(store.subscribe, store.read, store.read);
  return { state, refresh: store.refresh };
}

export function useRuns(id: string | undefined) {
  const target = useWorkspaceTarget();
  const [version, reload] = useState(0);
  const [result, set] = useState<{
    id: string;
    runs: readonly ScheduledTaskRun[];
    error: string | null;
  }>();
  usePlatformEvents((event) => {
    if (event.kind === "schedule.run.upserted" && event.run.taskId === id) reload((n) => n + 1);
  });
  useEffect(() => {
    if (!id) return;
    let current = true;
    void getPlatformApi(target)
      .then((api) => api.listScheduledTaskRuns(id))
      .then(
        (runs) => {
          if (current) set({ id, runs, error: null });
        },
        (e) => {
          if (current) set({ id, runs: [], error: describeApiError(e, "Could not load runs.") });
        },
      );
    return () => {
      current = false;
    };
  }, [target, id, version]);
  return result?.id === id ? result : undefined;
}
