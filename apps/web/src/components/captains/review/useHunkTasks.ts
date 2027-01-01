import { describeApiError } from "@scuttle/client-runtime";
import type { HunkVerdict, UpsertHunkVerdictRequest } from "@scuttle/contracts";
import { useState } from "react";

export type HunkAction =
  | { readonly kind: "keep" }
  | { readonly kind: "reject" }
  | { readonly kind: "comment"; readonly text: string }
  /** Takes back a keep or a rejection. A comment on the hunk stays. */
  | { readonly kind: "undo" }
  | { readonly kind: "delete-comment" };

export interface VerdictWriter {
  readonly onSaveVerdict: (request: UpsertHunkVerdictRequest) => Promise<unknown>;
  readonly onDeleteVerdict: (filePath: string, contentHash: string) => Promise<unknown>;
}

interface HunkTask {
  readonly busy: boolean;
  readonly error: string | null;
}

const IDLE: HunkTask = { busy: false, error: null };

export type HunkTasks = ReturnType<typeof useHunkTasks>;

/** Sends one verdict per hunk at a time and keeps a failure beside the hunk it belongs to. */
export function useHunkTasks({ onSaveVerdict, onDeleteVerdict }: VerdictWriter) {
  const [tasks, setTasks] = useState<ReadonlyMap<string, HunkTask>>(new Map());
  const keyOf = (filePath: string, hash: string) => `${filePath}\n${hash}`;
  const set = (key: string, task: HunkTask) =>
    setTasks((current) => new Map(current).set(key, task));

  const send = (
    filePath: string,
    contentHash: string,
    comment: string | null,
    action: HunkAction,
  ) => {
    const save = (verdict: HunkVerdict["verdict"], text: string | null) =>
      onSaveVerdict({ filePath, contentHash, verdict, comment: text });
    switch (action.kind) {
      case "keep":
      case "reject":
        return save(action.kind, comment);
      case "comment":
        return save("comment", action.text);
      case "undo":
        return comment === null ? onDeleteVerdict(filePath, contentHash) : save("comment", comment);
      case "delete-comment":
        return onDeleteVerdict(filePath, contentHash);
    }
  };

  return {
    taskOf: (filePath: string, hash: string | undefined) =>
      (hash === undefined ? undefined : tasks.get(keyOf(filePath, hash))) ?? IDLE,
    run: async (filePath: string, hash: string, comment: string | null, action: HunkAction) => {
      const key = keyOf(filePath, hash);
      if (tasks.get(key)?.busy === true) return false;
      set(key, { busy: true, error: null });
      try {
        await send(filePath, hash, comment, action);
        set(key, IDLE);
        return true;
      } catch (cause) {
        set(key, { busy: false, error: describeApiError(cause, "Could not save this.") });
        return false;
      }
    },
  };
}
