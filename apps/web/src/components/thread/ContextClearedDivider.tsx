import { Minimize as MinimizeIcon } from "@mynaui/icons-react";
import type { Thread, ThreadTurn } from "@scuttle/contracts";
import { Icon } from "@/components/ui/Icon.tsx";

export type ContextBoundaryKind = "cleared" | "compacted";

export const contextTailBoundary = (
  turns: ReadonlyArray<Pick<ThreadTurn, "sessionEpoch">>,
  thread: Pick<Thread, "sessionEpoch" | "activeSummary">,
): ContextBoundaryKind | null => {
  if (turns.length === 0) return null;

  const lastTurnEpoch = turns.at(-1)?.sessionEpoch ?? 0;
  const currentEpoch = thread.sessionEpoch ?? 0;
  if (currentEpoch <= lastTurnEpoch) return null;

  return thread.activeSummary?.trim() ? "compacted" : "cleared";
};

export const isContextClearedTail = (
  turns: ReadonlyArray<Pick<ThreadTurn, "sessionEpoch">>,
  thread: Pick<Thread, "sessionEpoch" | "activeSummary">,
): boolean => contextTailBoundary(turns, thread) === "cleared";

export function ContextBoundaryDivider({ kind }: { readonly kind: ContextBoundaryKind | null }) {
  if (kind === null) return null;

  if (kind === "compacted") {
    return (
      <div
        role="status"
        aria-live="polite"
        data-context-compacted=""
        className="my-5 flex items-center gap-3"
      >
        <span className="h-px flex-1 bg-edge" />
        <span className="inline-flex items-center gap-1.5 text-meta text-fg-muted">
          <Icon icon={MinimizeIcon} className="size-3.5" />
          Context compacted
        </span>
        <span className="h-px flex-1 bg-edge" />
      </div>
    );
  }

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

export function ContextClearedDivider({ visible }: { readonly visible: boolean }) {
  return <ContextBoundaryDivider kind={visible ? "cleared" : null} />;
}

export function SessionEpochDivider({ label }: { readonly label: string }) {
  return (
    <div data-session-boundary="" className="mb-6 flex items-center gap-3">
      <span className="h-px flex-1 bg-edge" />
      <span className="inline-flex items-center gap-1.5 text-meta text-fg-muted">
        <Icon icon={MinimizeIcon} className="size-3.5" />
        {label}
      </span>
      <span className="h-px flex-1 bg-edge" />
    </div>
  );
}
