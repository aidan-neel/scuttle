import {
  ArrowLeftRight as ArrowLeftRightIcon,
  ChevronDown as ChevronDownIcon,
  DangerTriangle as DangerTriangleIcon,
} from "@mynaui/icons-react";
import type { EnvironmentHandoff, Thread } from "@scuttle/contracts";
import { type ReactNode, useId, useState } from "react";
import { relativeAgo } from "@/components/settings/cloudFormat.ts";
import { MarkdownView } from "@/components/thread/MarkdownView.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { bindingLabel } from "@/lib/localMachine.ts";
import { useLocalMachine } from "@/lib/useLocalMachine.ts";
import { cn } from "@/lib/utils";
import { inSentence } from "./moveSubject.ts";
import { usePendingMove } from "./usePendingMove.ts";

/** One line across the conversation, like the divider a compacted context leaves. */
function MoveLine({ children }: { readonly children: ReactNode }) {
  return (
    <div className="flex min-h-7 items-center gap-3 text-meta text-fg-muted">
      <span className="h-px min-w-4 flex-1 bg-edge" />
      {children}
      <span className="h-px min-w-4 flex-1 bg-edge" />
    </div>
  );
}

function MovedRow({ handoff }: { readonly handoff: EnvironmentHandoff }) {
  const [open, setOpen] = useState(false);
  const notesId = useId();
  const machine = useLocalMachine();
  const to = inSentence(bindingLabel(machine, handoff.to));
  const from = inSentence(bindingLabel(machine, handoff.from));
  const when = relativeAgo(handoff.createdAt);

  return (
    <li data-environment-handoff={handoff.id}>
      <MoveLine>
        <button
          type="button"
          tabIndex={0}
          aria-expanded={open}
          aria-controls={notesId}
          title={`From ${from}${when === null ? "" : `, ${when}`}`}
          onClick={() => setOpen((value) => !value)}
          className="flex h-7 min-w-0 cursor-pointer items-center gap-1.5 rounded-control px-2 outline-none transition-colors duration-(--dur-hover) hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus"
        >
          <Icon icon={ArrowLeftRightIcon} className="size-3.5 shrink-0" />
          <span className="truncate">Moved to {to}</span>
          <Icon
            icon={ChevronDownIcon}
            className={cn(
              "size-3 shrink-0 transition-[rotate] duration-150 motion-reduce:transition-none",
              open && "rotate-180",
            )}
          />
        </button>
      </MoveLine>
      <div
        id={notesId}
        hidden={!open}
        className="mt-2 overflow-hidden rounded-card bg-fg/4 shadow-raised"
      >
        {open && (
          <div className="scroll-fade-y max-h-80 overflow-y-auto overscroll-contain px-4 py-1 text-label">
            <MarkdownView content={handoff.summary} />
          </div>
        )}
      </div>
    </li>
  );
}

export function MovedRows({
  handoffs,
}: {
  readonly handoffs: ReadonlyArray<EnvironmentHandoff> | undefined;
}) {
  if (handoffs === undefined || handoffs.length === 0) return null;

  return (
    <ol aria-label="Moves" className="my-5 flex flex-col gap-2">
      {handoffs.map((handoff) => (
        <MovedRow key={handoff.id} handoff={handoff} />
      ))}
    </ol>
  );
}

/** The move this conversation waits on, or the one that failed, where the moved row will stand. */
export function PendingMoveRow({ thread }: { readonly thread: Thread }) {
  const machine = useLocalMachine();
  const { pending, stage, sending, error, cancel, retry } = usePendingMove(thread);
  if (pending === undefined || stage === null) return null;

  const to = inSentence(bindingLabel(machine, pending.to));
  if (stage === "failed") {
    return (
      <div
        role="alert"
        data-pending-move="failed"
        className="my-5 flex flex-col gap-2.5 rounded-card bg-fg/4 shadow-raised py-3 pr-3 pl-4 sm:flex-row sm:items-center sm:gap-4"
      >
        <div className="flex min-w-0 flex-1 gap-2.5">
          <span className="grid h-5 shrink-0 place-items-center text-danger">
            <Icon icon={DangerTriangleIcon} className="size-4" />
          </span>
          <p className="min-w-0 text-label leading-5 text-pretty wrap-anywhere text-fg">
            {error ?? pending.failure}
          </p>
        </div>
        <div className="flex shrink-0 justify-end gap-1.5">
          <Button variant="ghost" disabled={sending} onClick={() => void cancel()}>
            Stay here
          </Button>
          <Button disabled={sending} onClick={() => void retry()}>
            {sending && <DotSpinner variant="working" label="Moving" />}
            {sending ? "Moving…" : "Try again"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div role="status" data-pending-move={stage} className="my-5">
      <MoveLine>
        <span className="flex min-w-0 items-center gap-1.5">
          {stage === "moving" ? (
            <DotSpinner variant="working" label="Moving" className="size-3.5" />
          ) : (
            <Icon icon={ArrowLeftRightIcon} className="size-3.5 shrink-0" />
          )}
          <span className="truncate">
            {error ??
              (stage === "moving" ? `Moving to ${to}…` : `Moves to ${to} when this turn ends`)}
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="text-meta"
            disabled={sending}
            onClick={() => void cancel()}
          >
            Cancel
          </Button>
        </span>
      </MoveLine>
    </div>
  );
}
