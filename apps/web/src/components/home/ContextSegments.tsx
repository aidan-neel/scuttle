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
  return (
    <>
      <div className="mt-2.5 flex h-1.5 overflow-hidden rounded-full bg-fg/8">
        {segments.map((segment) => (
          <span
            key={segment.key}
            className={SEGMENT_COLOR[segment.key]}
            style={{ width: `${widthPercent(segment.tokens, budgetTokens)}%` }}
          />
        ))}
      </div>
      <ul className="mt-2.5 space-y-1">
        {segments.map((segment) => (
          <li key={segment.key} className="flex h-6 items-center gap-2 text-label">
            <span className={cn("size-2 shrink-0 rounded-full", SEGMENT_COLOR[segment.key])} />
            <span className="min-w-0 flex-1 truncate text-fg-secondary">{segment.label}</span>
            <span className="tabular-nums text-fg-muted">{formatTokens(segment.tokens)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}
