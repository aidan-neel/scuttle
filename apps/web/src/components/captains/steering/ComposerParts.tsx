import { ArrowUp as SendIcon, ChevronDown as ChevronDownIcon } from "@mynaui/icons-react";
import type { ComponentProps, KeyboardEvent, ReactNode, Ref } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";

export function ComposerPrompt({
  value,
  label,
  inputRef,
  onChange,
  onKeyDown,
}: {
  readonly value: string;
  readonly label: string;
  readonly inputRef?: Ref<HTMLTextAreaElement>;
  readonly onChange: (value: string) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
}) {
  return (
    <textarea
      ref={inputRef}
      rows={1}
      value={value}
      placeholder={label}
      aria-label={label}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
      className="block field-sizing-content max-h-44 min-h-5.5 w-full resize-none bg-transparent px-1.5 text-prompt text-fg outline-none placeholder:text-fg-faint"
    />
  );
}

/** Works as a menu trigger, since it passes every button prop through. */
export function ComposerPill({
  leading,
  children,
  className,
  ...props
}: ComponentProps<typeof Button> & { readonly leading?: ReactNode }) {
  return (
    <Button
      variant="ghost"
      className={cn("min-w-0 shrink px-2", className)}
      morphWidth={false}
      {...props}
    >
      {leading}
      <span className="truncate leading-4.5">{children}</span>
      <Icon icon={ChevronDownIcon} className="size-[0.8125rem] text-fg-muted" />
    </Button>
  );
}

export function SendButton({
  ready,
  onSend,
}: {
  readonly ready: boolean;
  readonly onSend: () => void;
}) {
  return (
    <Button
      variant={ready ? "primary" : "ghost"}
      size="icon"
      aria-label="Send"
      aria-disabled={!ready}
      onClick={() => {
        if (ready) onSend();
      }}
      className={cn(
        "ml-1 rounded-full",
        !ready &&
          "cursor-default bg-(--wash-strong) text-fg-faint hover:text-fg-faint active:scale-100",
      )}
    >
      <Icon icon={SendIcon} strokeWidth={2.1} />
    </Button>
  );
}
