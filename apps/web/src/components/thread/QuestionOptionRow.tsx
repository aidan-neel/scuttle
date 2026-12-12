import { Check as CheckIcon, Pencil as PencilIcon } from "@mynaui/icons-react";
import type { ApprovalOption } from "@scuttle/contracts";
import type { KeyboardEvent } from "react";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";

const MARK = "inline-flex size-5 shrink-0 items-center justify-center";
const KEYCAP = cn(
  MARK,
  "rounded-chip font-mono text-[0.6875rem] text-fg-muted shadow-[inset_0_0_0_1px_var(--color-edge-strong)]",
);
const ROW =
  "flex w-full items-start gap-2.5 rounded-row px-2.5 py-1.5 text-left transition-[background-color,box-shadow] duration-(--dur-hover)";
const ROW_SELECTED = "bg-raised shadow-[inset_0_0_0_1px_var(--color-edge-strong)]";

function SelectedMark({ multi }: { readonly multi: boolean }) {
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
      tabIndex={0}
      role={multi ? "checkbox" : "radio"}
      aria-checked={selected}
      aria-keyshortcuts={index < 9 ? String(index + 1) : undefined}
      disabled={disabled}
      onClick={onPick}
      className={cn(
        ROW,
        "cursor-pointer outline-none focus-visible:shadow-focus disabled:cursor-default",
        selected ? ROW_SELECTED : "hover:bg-(--wash)",
        flashing && "bg-hover",
      )}
    >
      {selected ? (
        <SelectedMark multi={multi} />
      ) : (
        <kbd aria-hidden data-question-keycap="" className={KEYCAP}>
          {index < 9 ? index + 1 : "·"}
        </kbd>
      )}
      <span className="min-w-0 flex-1">
        <span className="block text-body font-medium break-words text-fg">{option.label}</span>
        {showDetail && (
          <span className="mt-px block text-label break-words text-fg-muted">
            {option.description}
          </span>
        )}
      </span>
    </button>
  );
}

export function QuestionCustomRow({
  text,
  chosen,
  multi,
  placeholder,
  disabled,
  onChange,
  onKeyDown,
}: {
  readonly text: string;
  readonly chosen: boolean;
  readonly multi: boolean;
  readonly placeholder: string;
  readonly disabled: boolean;
  readonly onChange: (text: string) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}) {
  return (
    <label
      data-question-custom={chosen ? "chosen" : "idle"}
      className={cn(
        ROW,
        "cursor-text items-center focus-within:shadow-[inset_0_0_0_1px_var(--color-edge-strong)]",
        chosen ? ROW_SELECTED : "hover:bg-(--wash) focus-within:bg-raised",
      )}
    >
      {chosen ? (
        <SelectedMark multi={multi} />
      ) : (
        <span aria-hidden className={KEYCAP}>
          <Icon icon={PencilIcon} className="size-3" />
        </span>
      )}
      <input
        type="text"
        value={text}
        disabled={disabled}
        aria-label="Custom answer"
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        className={cn(
          "h-5 min-w-0 flex-1 bg-transparent text-body outline-none placeholder:text-fg-muted disabled:opacity-60",
          chosen ? "text-fg" : "text-fg-secondary",
        )}
      />
    </label>
  );
}
