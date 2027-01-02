import type { TokenCounts } from "@scuttle/contracts";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { formatTokens } from "./usageFormat.ts";

const TOKEN_TYPE_SEGMENTS = [
  { key: "inputTokens", label: "Input", color: "var(--usage-token-input)" },
  { key: "cacheReadTokens", label: "Cache read", color: "var(--usage-token-cache-read)" },
  { key: "cacheWriteTokens", label: "Cache write", color: "var(--usage-token-cache-write)" },
  { key: "outputTokens", label: "Output", color: "var(--usage-token-output)" },
] as const;

type TokenTypeKey = (typeof TOKEN_TYPE_SEGMENTS)[number]["key"];

export function TokenTypeBreakdown({
  totals,
  compact = false,
}: {
  readonly totals: TokenCounts;
  readonly compact?: boolean;
}) {
  const [hoveredTypeKey, setHoveredTypeKey] = useState<TokenTypeKey | null>(null);
  const totalProcessed = totals.processedTokens;
  const cacheDenominator =
    totals.cacheMeasuredTokens ??
    totals.inputTokens + totals.cacheReadTokens + totals.cacheWriteTokens;
  const cacheHitPct = cacheDenominator > 0 ? (totals.cacheReadTokens / cacheDenominator) * 100 : 0;

  return (
    <div className="space-y-2 px-4 py-3">
      <div className="flex items-center justify-between gap-2 text-meta">
        <span className="text-fg-muted">Tokens by type</span>
        {cacheDenominator > 0 && (
          <span className="text-fg-faint tabular-nums">{cacheHitPct.toFixed(1)}% cache hit</span>
        )}
      </div>
      <div
        skullet-block=""
        onPointerLeave={() => setHoveredTypeKey(null)}
        className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-white/[0.06]"
      >
        {TOKEN_TYPE_SEGMENTS.map((seg) => {
          const value = totals[seg.key];
          if (value <= 0 || totalProcessed <= 0) return null;
          const pct = Math.max(1.2, (value / totalProcessed) * 100);
          const sharePct = ((value / totalProcessed) * 100).toFixed(1);
          const dimmed = hoveredTypeKey !== null && hoveredTypeKey !== seg.key;
          return (
            <span
              key={seg.key}
              title={`${seg.label}: ${value.toLocaleString()} (${sharePct}%)`}
              onPointerEnter={() => setHoveredTypeKey(seg.key)}
              style={{ width: `${pct}%`, backgroundColor: seg.color }}
              className={cn(
                "h-full rounded-[1px] transition-[width,opacity] duration-150 ease-out-quint",
                dimmed && "opacity-30",
              )}
            />
          );
        })}
      </div>
      <div
        onPointerLeave={() => setHoveredTypeKey(null)}
        className={cn(
          "items-center gap-x-4 gap-y-1 text-meta tabular-nums",
          compact ? "grid grid-cols-2" : "flex flex-wrap",
        )}
      >
        {TOKEN_TYPE_SEGMENTS.map((seg) => {
          const dimmed = hoveredTypeKey !== null && hoveredTypeKey !== seg.key;
          return (
            <span
              key={seg.key}
              title={totals[seg.key].toLocaleString()}
              onPointerEnter={() => setHoveredTypeKey(seg.key)}
              className={cn(
                "inline-flex cursor-default items-center gap-1.5 text-fg-muted transition-opacity duration-150",
                dimmed && "opacity-40",
              )}
            >
              <span
                aria-hidden
                style={{ backgroundColor: seg.color }}
                className="size-1.5 rounded-[2px]"
              />
              <span>{seg.label}</span>
              <span className={cn("font-medium text-fg-secondary", compact && "ml-auto")}>
                {formatTokens(totals[seg.key])}
              </span>
            </span>
          );
        })}
      </div>
    </div>
  );
}
