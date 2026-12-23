import { cn } from "@/lib/utils";
import { type ComposerContextUsage, type ContextSegmentKey, formatTokens } from "./contextUsage.ts";

const SEGMENT_COLOR: Record<ContextSegmentKey, string> = {
  system: "bg-fg-muted",
  tools: "bg-claude",
  rules: "bg-warning",
  skills: "bg-merged",
  mcp: "bg-success",
  environment: "bg-[color-mix(in_oklch,var(--color-success),var(--color-primary))]",
  conversation: "bg-primary",
  unattributed: "bg-fg-muted/50",
};

const widthPercent = (tokens: number, budgetTokens: number) =>
  budgetTokens <= 0 ? 0 : Math.min(100, (tokens / budgetTokens) * 100);

interface ContextSegmentsProps {
  readonly segments: ComposerContextUsage["segments"];
  readonly budgetTokens: number;
}

export function ContextSegments({ segments, budgetTokens }: ContextSegmentsProps) {
  const filled = segments.filter((segment) => segment.tokens > 0);

  return (
    <>
      <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-fg/8">
        {filled.map((segment) => (
          <span
            key={segment.key}
            className={SEGMENT_COLOR[segment.key]}
            style={{ width: `${widthPercent(segment.tokens, budgetTokens)}%` }}
          />
        ))}
      </div>
      <ul className="mt-3 flex flex-col gap-2">
        {segments.map(({ key, label, tokens }) => (
          <li key={key} className="flex items-center gap-2.5 text-label">
            <span
              className={cn(
                "size-2 shrink-0 rounded-[2.5px]",
                SEGMENT_COLOR[key],
                tokens === 0 && "opacity-35",
              )}
            />
            <span className="min-w-0 flex-1 truncate text-fg-muted">{label}</span>
            <span className={cn("tabular-nums", tokens === 0 ? "text-fg-faint" : "text-fg")}>
              {formatTokens(tokens)}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}
