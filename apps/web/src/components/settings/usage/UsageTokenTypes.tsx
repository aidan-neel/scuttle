import type { UsageReport } from "@scuttle/contracts";
import { SettingsGroup, SettingsRow } from "../primitives.tsx";
import { formatShare, formatTokens, formatUsd } from "./usageFormat.ts";

const TOKEN_TYPES = [
  { key: "cacheReadTokens", label: "Cached input", color: "var(--usage-token-cache-read)" },
  { key: "cacheWriteTokens", label: "Cache writes", color: "var(--usage-token-cache-write)" },
  { key: "inputTokens", label: "New input", color: "var(--usage-token-input)" },
  { key: "outputTokens", label: "Output", color: "var(--usage-token-output)" },
] as const;

export function UsageTokenTypes({ totals }: { readonly totals: UsageReport["totals"] }) {
  const parts = TOKEN_TYPES.map((type) => ({ ...type, tokens: totals[type.key] }));

  return (
    <SettingsGroup title="Tokens by type">
      <div className="px-4 pt-3 pb-3">
        <div aria-hidden skullet-block="" className="flex h-2 gap-0.5 overflow-hidden rounded-full">
          {parts
            .filter((part) => part.tokens > 0)
            .map((part) => (
              <span
                key={part.key}
                style={{ flexGrow: part.tokens, backgroundColor: part.color }}
                className="min-w-1 basis-0"
              />
            ))}
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
          {parts.map((part) => (
            <div key={part.key}>
              <dt className="flex items-center gap-2 text-label text-fg-muted">
                <span
                  aria-hidden
                  style={{ backgroundColor: part.color }}
                  className="size-2 rounded-[2px]"
                />
                {part.label}
              </dt>
              <dd className="mt-0.5 text-body text-fg tabular-nums">
                {formatTokens(part.tokens)}
                <span className="ml-2 text-label text-fg-muted">
                  {formatShare(part.tokens / totals.processedTokens)}
                </span>
              </dd>
            </div>
          ))}
        </dl>
      </div>
      {totals.cacheSavingsUsd > 0 && (
        <SettingsRow
          title="Saved by caching"
          hint="What the cached input would have cost at the full input price"
          control={
            <span className="text-body text-fg tabular-nums">
              {formatUsd(totals.cacheSavingsUsd)}
            </span>
          }
        />
      )}
    </SettingsGroup>
  );
}
