import type { ThreadAsk } from "@scuttle/contracts";
import type { ThreadAskId } from "@scuttle/shared/ids";
import { Check, ChevronRight, X } from "@mynaui/icons-react";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import { NeedsYouDiamond } from "../primitives/index.ts";

const PILL =
  "inline-flex h-[1.875rem] max-w-full min-w-0 items-center gap-[0.4375rem] rounded-full pr-[0.5625rem] pl-2.5 text-label";

function AskPill({
  ask,
  onOpen,
}: {
  readonly ask: ThreadAsk;
  readonly onOpen: (askId: ThreadAskId) => void;
}) {
  if (ask.status === "pending") {
    return (
      <button
        type="button"
        tabIndex={0}
        onClick={() => onOpen(ask.id)}
        className={cn(
          PILL,
          "cursor-pointer bg-attention-wash font-semibold text-attention outline-none transition-[background-color] duration-(--dur-hover) ease-hover hover:bg-attention/20 focus-visible:shadow-focus",
        )}
      >
        <NeedsYouDiamond size={10} />
        <span className="truncate">{ask.title}</span>
        <Icon icon={ChevronRight} className="size-3.5 shrink-0" />
      </button>
    );
  }

  const answered = ask.status === "answered";
  return (
    <span className={cn(PILL, "bg-(--wash) pr-3 text-fg-muted")}>
      <Icon
        icon={answered ? Check : X}
        label={answered ? "Answered" : "Dismissed"}
        strokeWidth={2}
        className="size-3.5 shrink-0"
      />
      <span className={cn("truncate", !answered && "line-through")}>{ask.title}</span>
    </span>
  );
}

export function InlineAskPills({
  asks,
  onOpen,
  className,
}: {
  readonly asks: ReadonlyArray<ThreadAsk>;
  readonly onOpen: (askId: ThreadAskId) => void;
  readonly className?: string;
}) {
  if (asks.length === 0) return null;

  return (
    <ul className={cn("flex min-w-0 flex-wrap gap-x-2 gap-y-1.5", className)}>
      {asks.map((ask) => (
        <li key={ask.id} className="flex max-w-full min-w-0">
          <AskPill ask={ask} onOpen={onOpen} />
        </li>
      ))}
    </ul>
  );
}
