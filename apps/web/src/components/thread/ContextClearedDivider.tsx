import type { Thread, ThreadTurn } from "@scuttle/contracts";

export const isContextClearedTail = (
  turns: ReadonlyArray<Pick<ThreadTurn, "sessionEpoch">>,
  thread: Pick<Thread, "sessionEpoch" | "activeSummary">,
): boolean => {
  if (turns.length === 0) return false;

  const lastTurnEpoch = turns.at(-1)?.sessionEpoch ?? 0;
  const currentEpoch = thread.sessionEpoch ?? 0;

  return currentEpoch > lastTurnEpoch && !thread.activeSummary?.trim();
};

export function ContextClearedDivider({ visible }: { readonly visible: boolean }) {
  if (!visible) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-context-cleared=""
      className="my-5 flex items-center gap-3"
    >
      <span className="h-px flex-1 bg-edge" />
      <span className="text-meta text-fg-muted">Context cleared</span>
      <span className="h-px flex-1 bg-edge" />
    </div>
  );
}
