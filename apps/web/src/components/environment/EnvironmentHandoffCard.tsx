import {
  ArrowLeftRight as ArrowLeftRightIcon,
  ChevronDown as ChevronDownIcon,
} from "@mynaui/icons-react";
import type { EnvironmentHandoff } from "@scuttle/contracts";
import { useId, useState } from "react";
import { relativeAgo } from "@/components/settings/cloudFormat.ts";
import { MarkdownView } from "@/components/thread/MarkdownView.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { bindingLabel } from "@/lib/localMachine.ts";
import { useLocalMachine } from "@/lib/useLocalMachine.ts";
import { cn } from "@/lib/utils";

function EnvironmentHandoffCard({ handoff }: { readonly handoff: EnvironmentHandoff }) {
  const [open, setOpen] = useState(false);
  const summaryId = useId();
  const machine = useLocalMachine();
  const to = bindingLabel(machine, handoff.to);
  const when = relativeAgo(handoff.createdAt);

  return (
    <li
      data-environment-handoff={handoff.id}
      className="rounded-card border border-edge bg-panel/60 px-3.5 py-3"
    >
      <div className="flex items-center gap-3">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-fg/6 text-fg-secondary">
          <Icon icon={ArrowLeftRightIcon} className="size-[0.9375rem]" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-body leading-5 font-medium text-fg">Moved to {to}</span>
          <span className="truncate text-meta text-fg-muted">
            From {bindingLabel(machine, handoff.from)}
            {when === null ? "" : ` · ${when}`} · Environment handoff
          </span>
        </span>
        <button
          type="button"
          tabIndex={0}
          aria-expanded={open}
          aria-controls={summaryId}
          onClick={() => setOpen((value) => !value)}
          className="group/handoff flex h-7 shrink-0 items-center gap-1 rounded-control px-2 text-label text-fg-muted outline-none transition-colors duration-(--dur-hover) hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus"
        >
          {open ? "Hide handoff" : "View handoff"}
          <Icon
            icon={ChevronDownIcon}
            className={cn(
              "size-[0.8125rem] transition-[rotate] duration-150",
              open && "rotate-180",
            )}
          />
        </button>
      </div>
      <div id={summaryId} hidden={!open} className="mt-3 border-t border-edge pt-3">
        <p className="mb-2 truncate font-mono text-meta text-fg-faint" title={handoff.toCwd}>
          {handoff.fromCwd === handoff.toCwd
            ? handoff.toCwd
            : `${handoff.fromCwd} → ${handoff.toCwd}`}
        </p>
        {open && (
          <div className="max-h-80 overflow-y-auto overscroll-contain text-label">
            <MarkdownView content={handoff.summary} />
          </div>
        )}
      </div>
    </li>
  );
}

export function EnvironmentHandoffList({
  handoffs,
  className,
}: {
  readonly handoffs: ReadonlyArray<EnvironmentHandoff> | undefined;
  readonly className?: string;
}) {
  if (handoffs === undefined || handoffs.length === 0) return null;

  return (
    <ol aria-label="Environment handoffs" className={cn("flex flex-col gap-2 py-3", className)}>
      {handoffs.map((handoff) => (
        <EnvironmentHandoffCard key={handoff.id} handoff={handoff} />
      ))}
    </ol>
  );
}
