import { describeApiError } from "@scuttle/client-runtime";
import { useState } from "react";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import type { DiffHunk } from "./diffHunks.ts";
import type { HunkState } from "./HunkActions.tsx";

interface HunkEntry {
  readonly state: HunkState;
  readonly busy: boolean;
  readonly error: string | null;
}

export interface HunkVerdicts {
  readonly entryOf: (hunk: DiffHunk) => HunkEntry;
  readonly keep: (hunk: DiffHunk) => void;
  readonly reopen: (hunk: DiffHunk) => void;
  readonly send: (hunk: DiffHunk, prompt: string) => void;
}

const OPEN: HunkEntry = { state: "open", busy: false, error: null };

/** Lives above the diff tab, so verdicts survive a look at another tab. */
export function useHunkVerdicts(reviewId: string, threadId: string | null): HunkVerdicts | null {
  const { sendTurn } = useWorkspaceActions();
  const [entries, setEntries] = useState<ReadonlyMap<string, HunkEntry>>(new Map());
  if (threadId === null) return null;

  const keyOf = (hunk: DiffHunk) => `${reviewId}:${hunk.id}`;
  const set = (hunk: DiffHunk, entry: HunkEntry) =>
    setEntries((current) => new Map(current).set(keyOf(hunk), entry));

  return {
    entryOf: (hunk) => entries.get(keyOf(hunk)) ?? OPEN,
    keep: (hunk) => set(hunk, { ...OPEN, state: "kept" }),
    reopen: (hunk) => set(hunk, OPEN),
    send: (hunk, prompt) => {
      set(hunk, { ...OPEN, busy: true });
      sendTurn(threadId, { prompt }).then(
        () => set(hunk, { ...OPEN, state: "sent" }),
        (cause: unknown) =>
          set(hunk, { ...OPEN, error: describeApiError(cause, "Could not reach the agent.") }),
      );
    },
  };
}
