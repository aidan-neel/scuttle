import { type ProviderKind, quotaBurn, type UsageLimitWindow } from "@scuttle/contracts";
import {
  formatRemaining,
  formatResetCountdown,
  formatRunsOut,
  limitWindowTitle,
  quotaTone,
} from "@/components/settings/limits/limitsModel.ts";
import { QUOTA_TEXT_TONE, QuotaMeter } from "@/components/settings/limits/QuotaMeter.tsx";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { cn } from "@/lib/utils";
import type { QuotaAccount } from "./quotaGauge.ts";

export function QuotaAccountList({
  accounts,
  nowMs,
}: {
  readonly accounts: ReadonlyArray<QuotaAccount>;
  readonly nowMs: number;
}) {
  return (
    <ul className="flex flex-col gap-5">
      {accounts.map(({ snapshot }) => (
        <li key={snapshot.providerId}>
          <div className="flex items-center gap-2">
            <BrandLogo brand={snapshot.providerKind} className="size-4 shrink-0" />
            <span className="min-w-0 truncate text-body font-medium text-fg">
              {snapshot.providerName}
            </span>
          </div>
          <div className="mt-2 flex flex-col gap-3">
            {snapshot.windows.map((window) => (
              <QuotaWindowRow
                key={window.id}
                providerKind={snapshot.providerKind}
                providerName={snapshot.providerName}
                window={window}
                nowMs={nowMs}
              />
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}

function QuotaWindowRow({
  providerKind,
  providerName,
  window,
  nowMs,
}: {
  readonly providerKind: ProviderKind;
  readonly providerName: string;
  readonly window: UsageLimitWindow;
  readonly nowMs: number;
}) {
  const title = limitWindowTitle(window);
  const countdown = formatResetCountdown(window.resetsAt, nowMs);
  const burn = quotaBurn(window, nowMs);

  return (
    <div className="tabular-nums">
      <div className="flex items-baseline justify-between gap-3 text-label">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="shrink-0 text-fg-secondary">{title}</span>
          {title !== window.label && (
            <span className="truncate text-meta text-fg-muted">{window.label}</span>
          )}
        </span>
        <span className={cn("shrink-0", QUOTA_TEXT_TONE[quotaTone(window.usedPercent)])}>
          {formatRemaining(window)}
        </span>
      </div>
      <QuotaMeter
        label={`${providerName} ${window.label} remaining`}
        window={window}
        providerKind={providerKind}
        className="mt-1.5 h-1"
      />
      {(countdown !== null || burn !== undefined) && (
        <div className="mt-1 flex justify-between gap-3 text-meta text-fg-muted">
          <span>{countdown}</span>
          {burn?.pace === "steady" && <span>On pace</span>}
          {burn?.pace === "fast" && (
            <span className="text-warning">{formatRunsOut(burn.runsOutAt, nowMs)}</span>
          )}
        </div>
      )}
    </div>
  );
}
