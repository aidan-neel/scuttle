import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Check } from "@mynaui/icons-react";
import type { ThreadAsk } from "@scuttle/contracts";
import { useId } from "react";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import { KeyCap } from "../primitives/index.ts";
import { recommendedOptionId } from "./askDrafts.ts";

const MAX_BULLETS = 3;
const KEYED_OPTIONS = 9;

const pickText = (ask: ThreadAsk): string | null => {
  const reason = ask.recommendationReason?.trim() ?? "";
  const label = ask.options.find((option) => option.id === recommendedOptionId(ask))?.label;
  if (label === undefined) return reason === "" ? null : reason;
  return reason === "" ? label : `${label.replace(/[.!?]$/, "")}. ${reason}`;
};

export function NeedsYouQuestion({
  ask,
  selectedOptionId,
  disabled,
  onSelect,
}: {
  readonly ask: ThreadAsk;
  readonly selectedOptionId: string | null;
  readonly disabled: boolean;
  readonly onSelect: (optionId: string) => void;
}) {
  const titleId = useId();
  const pick = pickText(ask);
  const recommended = recommendedOptionId(ask);

  return (
    <div data-dock-scroll="" className="animate-dock-step motion-reduce:animate-none">
      <div className="flex flex-col gap-2.5 px-2.5 pt-1 pb-2.5">
        <h2 id={titleId} className="text-question font-semibold text-balance text-fg">
          {ask.title}
        </h2>
        {ask.summaryBullets.length > 0 && (
          <ul className="flex flex-col gap-[0.1875rem]">
            {ask.summaryBullets.slice(0, MAX_BULLETS).map((bullet) => (
              <li key={bullet} className="flex gap-[0.5625rem] text-sm/5 text-fg-secondary">
                <span aria-hidden className="mt-2 size-1 shrink-0 rounded-full bg-fg-faint" />
                {bullet}
              </li>
            ))}
          </ul>
        )}
        {pick !== null && (
          <p className="pt-0.5 text-sm/[1.3125rem] text-fg-secondary">
            <span className="mr-1.5 font-semibold text-fg">My pick:</span>
            {pick}
          </p>
        )}
      </div>
      {ask.options.length > 0 && (
        <RadioGroup
          aria-labelledby={titleId}
          value={selectedOptionId}
          disabled={disabled}
          onValueChange={(next) => {
            if (typeof next === "string") onSelect(next);
          }}
          className="flex max-h-[min(18.75rem,40dvh)] flex-col gap-0.5 overflow-y-auto px-0.5 py-px"
        >
          {ask.options.map((option, index) => {
            const selected = option.id === selectedOptionId;
            return (
              <Radio.Root
                key={option.id}
                value={option.id}
                className={cn(
                  "flex min-h-9 shrink-0 cursor-pointer items-center gap-2.5 rounded-option py-[0.4375rem] pr-2.5 pl-[0.5625rem] text-left text-sm/[1.3125rem] outline-none transition-[background-color,color] duration-(--dur-hover) ease-hover focus-visible:shadow-focus data-disabled:cursor-default",
                  selected
                    ? "bg-(--wash-strong) font-semibold text-fg"
                    : "text-fg-secondary hover:bg-(--wash) hover:text-fg",
                )}
              >
                {index < KEYED_OPTIONS && <KeyCap selected={selected}>{index + 1}</KeyCap>}
                <span className="min-w-0">{option.label}</span>
                {option.id === recommended && (
                  <span className="shrink-0 text-meta font-normal text-fg-muted">Recommended</span>
                )}
                {option.detail !== undefined && (
                  <span className="min-w-0 truncate text-meta font-normal text-fg-faint">
                    {option.detail}
                  </span>
                )}
                {selected && (
                  <Icon icon={Check} strokeWidth={2} className="ml-auto size-4 shrink-0" />
                )}
              </Radio.Root>
            );
          })}
        </RadioGroup>
      )}
    </div>
  );
}
