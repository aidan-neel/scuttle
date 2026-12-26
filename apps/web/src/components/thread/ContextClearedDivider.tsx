import { Minimize as MinimizeIcon } from "@mynaui/icons-react";
import type { ModelSelection, ProviderSnapshot, Thread, ThreadTurn } from "@scuttle/contracts";
import { AnimatePresence, motion } from "motion/react";
import { useRef, useState } from "react";
import { type CompactingNotice, CompactingRow } from "@/components/thread/CompactingRow.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { displayModelName, upstreamOf } from "@/lib/modelGrouping.ts";
import { crossfade } from "@/lib/motion.ts";
import { isOptimisticTurnId } from "@/lib/threadDetailReducer.ts";
import { useMeasuredHeight } from "@/lib/useMeasuredHeight.ts";
import { cn } from "@/lib/utils.ts";

type ContextBoundary =
  | { readonly kind: "cleared" }
  | { readonly kind: "compacted" }
  | { readonly kind: "handoff-pending"; readonly target: ModelSelection }
  | { readonly kind: "handed-off"; readonly target: ModelSelection };

type SessionTurn = Pick<ThreadTurn, "id" | "sessionEpoch" | "modelSelection">;

const changedModel = (from: ModelSelection, to: ModelSelection) =>
  from.providerId !== to.providerId || from.model !== to.model;

const sessionBoundary = (
  last: SessionTurn,
  thread: Pick<Thread, "sessionEpoch" | "activeSummary">,
): ContextBoundary | null => {
  if ((thread.sessionEpoch ?? 0) <= (last.sessionEpoch ?? 0)) return null;
  return thread.activeSummary?.trim() ? { kind: "compacted" } : { kind: "cleared" };
};

/**
 * What a conversation's session did since its last turn. While it compacts, the notice stands where
 * the divider it ends in will, at the same height, so one fades into the other and nothing moves.
 */
export function ContextTailDividers({
  turns,
  thread,
  providers,
  notice = null,
  movedSince = false,
}: {
  readonly turns: ReadonlyArray<SessionTurn>;
  readonly thread: Pick<Thread, "sessionEpoch" | "activeSummary" | "modelSelection">;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly notice?: CompactingNotice | null;
  /** A move compacts the context, and its own row already says so. */
  readonly movedSince?: boolean;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const [noticed, setNoticed] = useState(false);
  if (notice !== null && !noticed) setNoticed(true);
  useMeasuredHeight(box, { morphKey: notice !== null });

  const last = turns.at(-1);
  const settled = last !== undefined && !isOptimisticTurnId(last.id) ? last : null;
  const boundary = settled === null ? null : sessionBoundary(settled, thread);
  const session = movedSince && boundary?.kind === "compacted" ? null : boundary;
  const handoff = settled !== null && changedModel(settled.modelSelection, thread.modelSelection);

  return (
    <>
      <div ref={box} data-context-tail="" className="relative">
        {notice !== null ? (
          <div aria-hidden className="h-14" />
        ) : (
          session !== null && (
            <div
              className={cn(
                noticed &&
                  "flow-root transition-opacity duration-150 ease-out motion-reduce:transition-none starting:opacity-0",
              )}
            >
              <ContextBoundaryDivider placement="tail" boundary={session} providers={providers} />
            </div>
          )
        )}
        <AnimatePresence initial={false}>
          {notice !== null && (
            <motion.div
              key="compacting"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={crossfade}
              className="absolute inset-x-0 top-0 flex h-14 items-center"
            >
              <CompactingRow notice={notice} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      {handoff && (
        <ContextBoundaryDivider
          placement="tail"
          boundary={{ kind: "handoff-pending", target: thread.modelSelection }}
          providers={providers}
        />
      )}
    </>
  );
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
