import { Check as CheckIcon } from "@mynaui/icons-react";
import type { ApprovalOption } from "@scuttle/contracts";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";

const MARK = "mt-px inline-flex size-5 shrink-0 items-center justify-center";

function OptionMark({
  index,
  multi,
  selected,
}: {
  readonly index: number;
  readonly multi: boolean;
  readonly selected: boolean;
}) {
  if (!selected) {
    return (
      <kbd
        aria-hidden
        data-question-keycap=""
        className={cn(
          MARK,
          "rounded-chip font-mono text-[0.6875rem] text-fg-muted shadow-[inset_0_0_0_1px_var(--color-edge-strong)]",
        )}
      >
        {index < 9 ? index + 1 : "·"}
      </kbd>
    );
  }

  return (
    <span
      aria-hidden
      data-question-mark={multi ? "checkbox" : "radio"}
      className={cn(MARK, "bg-primary text-on-primary", multi ? "rounded-chip" : "rounded-full")}
    >
      {multi ? (
        <Icon icon={CheckIcon} className="size-3.5" />
      ) : (
        <span className="size-2 rounded-full bg-on-primary" />
      )}
    </span>
  );
}

export function QuestionOptionRow({
  option,
  index,
  multi,
  selected,
  flashing,
  disabled,
  onPick,
}: {
  readonly option: ApprovalOption;
  readonly index: number;
  readonly multi: boolean;
  readonly selected: boolean;
  readonly flashing: boolean;
  readonly disabled: boolean;
  readonly onPick: () => void;
}) {
  const detail = option.description?.trim() ?? "";
  const showDetail =
    detail.length > 0 && detail.toLowerCase() !== option.label.trim().toLowerCase();

  return (
    <button
      type="button"
      role={multi ? "checkbox" : "radio"}
      aria-checked={selected}
      aria-keyshortcuts={index < 9 ? String(index + 1) : undefined}
      disabled={disabled}
      onClick={onPick}
      className={cn(
        "flex w-full cursor-pointer items-start gap-2.5 rounded-[0.625rem] px-2.5 py-2 text-left outline-none transition-[background-color,box-shadow] duration-(--dur-hover) focus-visible:shadow-focus disabled:cursor-default",
        selected
          ? "bg-raised shadow-[inset_0_0_0_1px_var(--color-edge-strong)]"
          : "hover:bg-(--wash)",
        flashing && "bg-hover",
      )}
    >
      <OptionMark index={index} multi={multi} selected={selected} />
      <span className="min-w-0 flex-1">
        <span className="block text-body break-words text-fg">{option.label}</span>
        {showDetail && (
          <span className="block text-label break-words text-fg-muted">{option.description}</span>
        )}
      </span>
    </button>
  );
}
