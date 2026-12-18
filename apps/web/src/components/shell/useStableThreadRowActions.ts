import { useEffect, useMemo, useRef } from "react";
import type { ThreadRowActions } from "./ThreadRowMenu.tsx";

/** One stable actions object for memoized rows; handlers always call the latest closures. */
export function useStableThreadRowActions(actions: ThreadRowActions): ThreadRowActions {
  const latest = useRef(actions);
  useEffect(() => {
    latest.current = actions;
  });
  return useMemo<ThreadRowActions>(
    () => ({
      open: (threadId) => latest.current.open(threadId),
      settle: (thread) => latest.current.settle(thread),
      stop: (thread) => latest.current.stop(thread),
      remove: (thread) => latest.current.remove(thread),
      rename: (thread) => latest.current.rename(thread),
      openWorkers: (thread) => latest.current.openWorkers(thread),
      moveEnvironment: (thread) => latest.current.moveEnvironment(thread),
      promoteToBot: (thread) => latest.current.promoteToBot(thread),
      organize: (thread, input) => latest.current.organize(thread, input),
      snooze: (thread) => latest.current.snooze(thread),
    }),
    [],
  );
}
