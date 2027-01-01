import { describeApiError } from "@scuttle/client-runtime";
import { useState } from "react";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import {
  type DiffHunk,
  hunkRejectPrompt,
  hunkRerollPrompt,
  hunkRestorePrompt,
} from "./diffHunks.ts";
import type { HunkState } from "./HunkActions.tsx";

interface HunkEntry {
  readonly state: HunkState;
  readonly busy: boolean;
  readonly error: string | null;
}

export interface HunkVerdicts {
  readonly entryOf: (hunk: DiffHunk) => HunkEntry;
  readonly keep: (hunk: DiffHunk) => void;
  readonly reject: (hunk: DiffHunk) => void;
  readonly comment: (hunk: DiffHunk, text: string) => void;
  readonly undo: (hunk: DiffHunk) => void;
}

const OPEN: HunkEntry = { state: "open", busy: false, error: null };

/** Lives above the diff tab, so verdicts survive a look at another tab. */
export function useHunkVerdicts(reviewId: string, threadId: string | null): HunkVerdicts | null {
  const { sendTurn } = useWorkspaceActions();
  const [entries, setEntries] = useState<ReadonlyMap<string, HunkEntry>>(new Map());
  if (threadId === null) return null;

  const keyOf = (hunk: DiffHunk) => `${reviewId}:${hunk.id}`;
  const entryOf = (hunk: DiffHunk) => entries.get(keyOf(hunk)) ?? OPEN;
  const set = (hunk: DiffHunk, entry: HunkEntry) =>
    setEntries((current) => new Map(current).set(keyOf(hunk), entry));

  const ask = (hunk: DiffHunk, prompt: string, state: HunkState) => {
    const before = entryOf(hunk);
    set(hunk, { ...before, busy: true, error: null });
    sendTurn(threadId, { prompt }).then(
      () => set(hunk, { ...OPEN, state }),
      (cause: unknown) =>
        set(hunk, {
          ...before,
          busy: false,
          error: describeApiError(cause, "Could not reach the agent."),
        }),
    );
  };

  return {
    entryOf,
    keep: (hunk) => set(hunk, { ...OPEN, state: "kept" }),
    reject: (hunk) => ask(hunk, hunkRejectPrompt(hunk), "rejected"),
    comment: (hunk, text) => ask(hunk, hunkRerollPrompt(hunk, text), "sent"),
    // The agent already has a rejection, so taking one back is another message to it.
    undo: (hunk) =>
      entryOf(hunk).state === "rejected"
        ? ask(hunk, hunkRestorePrompt(hunk), "open")
        : set(hunk, OPEN),
  };
}
