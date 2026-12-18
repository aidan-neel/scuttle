import type { Thread } from "@scuttle/contracts";
import { useMemo, useRef } from "react";
import type { UnifiedThreadRow } from "@/lib/useFleetThreads.ts";

/** Keeps the observed thread list referentially stable until its members actually change. */
export function useLiveThreads(
  local: ReadonlyArray<Thread>,
  rows: ReadonlyArray<UnifiedThreadRow>,
): ReadonlyArray<Thread> {
  const previousRef = useRef<ReadonlyArray<Thread>>([]);
  return useMemo(() => {
    const remote = rows.flatMap((row) =>
      row.kind === "live" && row.location === "remote" ? [row.thread] : [],
    );
    const next = [...local, ...remote];
    const previous = previousRef.current;
    if (
      previous.length === next.length &&
      previous.every((thread, index) => thread === next[index])
    ) {
      return previous;
    }
    previousRef.current = next;
    return next;
  }, [local, rows]);
}
