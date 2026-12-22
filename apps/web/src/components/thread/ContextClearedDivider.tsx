import { Minimize as MinimizeIcon } from "@mynaui/icons-react";
import type { ModelSelection, ProviderSnapshot, Thread, ThreadTurn } from "@scuttle/contracts";
import { Icon } from "@/components/ui/Icon.tsx";
import { displayModelName, upstreamOf } from "@/lib/modelGrouping.ts";
import { isOptimisticTurnId } from "@/lib/threadDetailReducer.ts";

type ContextBoundary =
  | { readonly kind: "cleared" }
  | { readonly kind: "compacted" }
  | { readonly kind: "handoff-pending"; readonly target: ModelSelection }
  | { readonly kind: "handed-off"; readonly target: ModelSelection };

type SessionTurn = Pick<ThreadTurn, "id" | "sessionEpoch" | "modelSelection">;

const changedModel = (from: ModelSelection, to: ModelSelection) =>
  from.providerId !== to.providerId || from.model !== to.model;

export function ContextTailDividers({
  turns,
  thread,
  providers,
}: {
  readonly turns: ReadonlyArray<SessionTurn>;
  readonly thread: Pick<Thread, "sessionEpoch" | "activeSummary" | "modelSelection">;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
}) {
  const last = turns.at(-1);
  if (!last || isOptimisticTurnId(last.id)) return null;
  const boundaries: ContextBoundary[] = [];
  if ((thread.sessionEpoch ?? 0) > (last.sessionEpoch ?? 0)) {
    boundaries.push(thread.activeSummary?.trim() ? { kind: "compacted" } : { kind: "cleared" });
  }
  if (changedModel(last.modelSelection, thread.modelSelection)) {
    boundaries.push({ kind: "handoff-pending", target: thread.modelSelection });
  }
  return boundaries.map((boundary) => (
    <ContextBoundaryDivider
      key={boundary.kind}
      placement="tail"
      boundary={boundary}
      providers={providers}
    />
  ));
}

export const contextTurnBoundary = (
  previous: SessionTurn | undefined,
  turn: SessionTurn,
): ContextBoundary | null => {
  if (!previous) return null;
  const advanced = (turn.sessionEpoch ?? 0) > (previous.sessionEpoch ?? 0);
  if (changedModel(previous.modelSelection, turn.modelSelection)) {
    return advanced || isOptimisticTurnId(turn.id)
      ? { kind: "handed-off", target: turn.modelSelection }
      : null;
  }
  return advanced ? { kind: "compacted" } : null;
};

const boundaryLabel = (boundary: ContextBoundary, providers: ReadonlyArray<ProviderSnapshot>) => {
  if (boundary.kind === "cleared") return "Context cleared";
  if (boundary.kind === "compacted") return "Context compacted";
  const { target } = boundary;
  const model = providers
    .find((p) => p.id === target.providerId)
    ?.models.find((m) => m.slug === target.model);
  const name = model ? displayModelName(model, upstreamOf(model.slug)) : target.model;
  return boundary.kind === "handoff-pending" ? `Handoff pending: ${name}` : `Handed off to ${name}`;
};

export function ContextBoundaryDivider({
  boundary,
  providers,
  placement,
}: {
  readonly boundary: ContextBoundary | null;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly placement: "tail" | "turn";
}) {
  if (!boundary) return null;
  const tail = placement === "tail";
  return (
    <div
      role={tail ? "status" : undefined}
      aria-live={tail ? "polite" : undefined}
      data-session-boundary={tail ? undefined : ""}
      data-context-cleared={boundary.kind === "cleared" ? "" : undefined}
      data-context-compacted={boundary.kind === "compacted" ? "" : undefined}
      data-handoff-pending={boundary.kind === "handoff-pending" ? "" : undefined}
      className={tail ? "my-5 flex items-center gap-3" : "mb-6 flex items-center gap-3"}
    >
      <span className="h-px flex-1 bg-edge" />
      <span className="inline-flex min-w-0 items-center gap-1.5 text-meta text-fg-muted">
        {boundary.kind !== "cleared" && <Icon icon={MinimizeIcon} className="size-3.5 shrink-0" />}
        <span className="truncate">{boundaryLabel(boundary, providers)}</span>
      </span>
      <span className="h-px flex-1 bg-edge" />
    </div>
  );
}
