import type { ProviderKind } from "@scuttle/contracts";
import type { HarnessTurnResult } from "./types.ts";

const turns = new Map<ProviderKind, number>();
const updates = new Map<ProviderKind, Promise<void>>();

export const isAnyCliUpdating = (): boolean => updates.size > 0;

export const isCliRunningTurns = (kind: ProviderKind): boolean => turns.has(kind);

/**
 * Holds back new turns of `kind` until the returned function is called, because a package manager
 * removes the old CLI before it puts the new one in place. Null while another update holds it.
 */
export const holdCliForUpdate = (kind: ProviderKind): (() => void) | null => {
  if (updates.has(kind)) return null;
  const done = Promise.withResolvers<void>();
  updates.set(kind, done.promise);

  return () => {
    updates.delete(kind);
    done.resolve();
  };
};

const waitForUpdate = async (kind: ProviderKind, signal: AbortSignal): Promise<void> => {
  const aborted = Promise.withResolvers<void>();
  const abort = () => aborted.resolve();
  signal.addEventListener("abort", abort, { once: true });
  try {
    while (!signal.aborted && updates.has(kind)) {
      await Promise.race([updates.get(kind), aborted.promise]);
    }
  } finally {
    signal.removeEventListener("abort", abort);
  }
};

/** Runs a turn on the `kind` CLI once no update is replacing it. */
export const runCliTurn = async (
  kind: ProviderKind,
  signal: AbortSignal,
  run: () => Promise<HarnessTurnResult>,
): Promise<HarnessTurnResult> => {
  if (updates.has(kind)) {
    await waitForUpdate(kind, signal);
    if (signal.aborted) return { interrupted: true };
  }
  turns.set(kind, (turns.get(kind) ?? 0) + 1);
  try {
    return await run();
  } finally {
    const left = (turns.get(kind) ?? 1) - 1;
    if (left > 0) turns.set(kind, left);
    else turns.delete(kind);
  }
};
