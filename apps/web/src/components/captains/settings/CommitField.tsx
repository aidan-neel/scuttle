import { type KeyboardEvent, type ReactNode, useState } from "react";
import { cn } from "@/lib/utils";

const FIELD =
  "rounded-control bg-fg/5 text-body text-fg caret-fg outline-none transition-colors duration-(--dur-hover) placeholder:text-fg-faint hover:bg-fg/7 focus-visible:shadow-focus";

interface CommitFieldProps {
  readonly label: string;
  readonly value: string;
  readonly accept?: (text: string) => boolean;
  readonly onCommit: (text: string) => void;
  readonly placeholder?: string;
  readonly prefix?: ReactNode;
  readonly numeric?: boolean;
  readonly maxLength?: number;
  readonly rows?: number;
  readonly className?: string;
}

/** Saves on blur or Enter. Escape puts the saved value back before it closes anything. */
export function CommitField({
  label,
  value,
  accept = () => true,
  onCommit,
  placeholder,
  prefix,
  numeric = false,
  maxLength,
  rows,
  className,
}: CommitFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? value;
  const invalid = draft !== null && !accept(draft.trim());

  const commit = () => {
    if (draft === null) return;
    const next = draft.trim();
    setDraft(null);
    if (next !== value && accept(next)) onCommit(next);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (!invalid) commit();
      return;
    }
    if (event.key !== "Escape" || draft === null || draft === value) return;
    event.preventDefault();
    event.stopPropagation();
    setDraft(null);
  };

  const shared = {
    "aria-label": label,
    "aria-invalid": invalid,
    value: text,
    placeholder,
    maxLength,
    onBlur: commit,
    onKeyDown,
    autoComplete: "off",
    spellCheck: rows !== undefined,
  };

  if (rows !== undefined) {
    return (
      <div className={cn("relative", className)}>
        <textarea
          {...shared}
          rows={rows}
          onChange={(event) => setDraft(event.target.value)}
          className={cn(FIELD, "block w-full resize-none px-3 pt-1.5 pb-6")}
        />
        {maxLength !== undefined && (
          <span className="pointer-events-none absolute right-3 bottom-1.5 text-meta text-fg-faint tabular-nums">
            {text.length}/{maxLength}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className={cn("relative h-8", className)}>
      {prefix !== undefined && (
        <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-body text-fg-muted">
          {prefix}
        </span>
      )}
      <input
        {...shared}
        type="text"
        inputMode={numeric ? "decimal" : "text"}
        onChange={(event) => setDraft(event.target.value)}
        className={cn(
          FIELD,
          "size-full px-3",
          prefix !== undefined && "pl-6.5",
          numeric && "tabular-nums",
          invalid && "text-danger",
        )}
      />
    </div>
  );
}
