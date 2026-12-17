import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type InlineChipTone = "accent" | "lens" | "skill" | "file" | "neutral";

export interface InlineChipLook {
  readonly lead: ReactNode;
  readonly label: string;
  readonly tone: InlineChipTone;
  readonly mono?: boolean | undefined;
}

interface InlineChipState {
  readonly selected?: boolean | undefined;
  readonly interactive?: boolean | undefined;
}

const TONE: Record<InlineChipTone, string> = {
  accent: "bg-input/[0.12] text-input",
  lens: "bg-[#3ec9a7]/[0.14] text-[#3ec9a7]",
  skill: "bg-claude/[0.12] text-claude",
  file: "bg-[#56b6e0]/[0.12] text-[#56b6e0]",
  neutral: "bg-fg/[0.07] text-fg-secondary",
};

const HOVER: Record<InlineChipTone, string> = {
  accent: "hover:bg-input/[0.2]",
  lens: "hover:bg-[#3ec9a7]/[0.22]",
  skill: "hover:bg-claude/[0.2]",
  file: "hover:bg-[#56b6e0]/[0.2]",
  neutral: "hover:bg-fg/[0.11]",
};

const MAX_LABEL = 42;
// macOS WebKit spell-checks every DOM text node in an edited paragraph, ignoring spellcheck="false"
// on non-editable descendants. Chip text drawn as generated content has no text node to underline.
export const GENERATED_LABEL = "after:content-[attr(data-label)]";

const clip = (label: string) =>
  label.length > MAX_LABEL ? `${label.slice(0, MAX_LABEL - 1).trimEnd()}…` : label;

const chipClass = (tone: InlineChipTone, { selected, interactive }: InlineChipState) =>
  cn(
    "mx-px inline-block rounded-[0.3125rem] px-[0.3125rem] py-[0.125rem] align-baseline leading-none whitespace-nowrap transition-[background-color,box-shadow] duration-(--dur-hover) select-none [&>svg]:inline-block [&>svg]:size-[0.9375rem] [&>svg]:align-[-0.1875rem]",
    TONE[tone],
    interactive ? cn("cursor-pointer", HOVER[tone]) : "cursor-default",
    selected && "shadow-[0_0_0_1px_var(--color-input)]",
  );

function ChipBody({ lead, label, mono }: Omit<InlineChipLook, "tone">) {
  return (
    <>
      {lead}
      <span
        data-label={clip(label)}
        className={cn("ml-1", GENERATED_LABEL, mono && "font-mono text-[0.84375rem]")}
      />
    </>
  );
}

type SpanProps = Omit<ComponentProps<"span">, "children">;
type ButtonProps = Omit<ComponentProps<"button">, "children" | "type">;

/** An inline pill for an embed in running text: an icon, a label, and a tone. */
export function InlineChip({
  lead,
  label,
  tone,
  mono,
  selected,
  interactive,
  className,
  ...props
}: InlineChipLook & InlineChipState & SpanProps) {
  return (
    <span {...props} className={cn(chipClass(tone, { selected, interactive }), className)}>
      <ChipBody lead={lead} label={label} mono={mono} />
    </span>
  );
}

/** An `InlineChip` that acts on click, such as opening a preview. */
export function InlineChipButton({
  lead,
  label,
  tone,
  mono,
  className,
  ...props
}: InlineChipLook & ButtonProps) {
  return (
    <button
      type="button"
      tabIndex={0}
      aria-label={label}
      {...props}
      className={cn(
        chipClass(tone, { interactive: true }),
        "font-[inherit] text-[length:inherit] focus-visible:shadow-focus focus-visible:outline-none",
        className,
      )}
    >
      <ChipBody lead={lead} label={label} mono={mono} />
    </button>
  );
}
