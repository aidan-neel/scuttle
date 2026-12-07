import { Refresh as RefreshIcon } from "@mynaui/icons-react";
import type {
  ProviderUsageLimitSnapshot,
  UsageLimitsReport,
  UsageLimitWindow,
} from "@scuttle/contracts";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { useLiveNow } from "@/lib/liveClock.ts";
import { loadUsageLimits, useUsageLimits } from "@/lib/usageLimits.ts";
import { cn } from "@/lib/utils";
import { SettingsGroup } from "../primitives.tsx";
import {
  formatQuotaPercent,
  formatResetCountdown,
  type QuotaTone,
  quotaTone,
} from "./usageLimitFormat.ts";

const FILL_TONE: Record<QuotaTone, string> = {
  ok: "bg-fg-muted",
  warning: "bg-warning",
  danger: "bg-danger",
};

const TEXT_TONE: Record<QuotaTone, string> = {
  ok: "text-fg-secondary",
  warning: "text-warning",
  danger: "text-danger",
};

function UsageLimitMeter({
  providerName,
  window,
  nowMs,
}: {
  readonly providerName: string;
  readonly window: UsageLimitWindow;
  readonly nowMs: number;
}) {
  const tone = quotaTone(window.usedPercent);
  const countdown = formatResetCountdown(window.resetsAt, nowMs);

  return (
    <div className="grid grid-cols-[3.5rem_minmax(0,1fr)_4.5rem] items-center gap-x-3 gap-y-1">
      <span className="truncate text-meta font-medium text-fg-secondary tabular-nums">
        {window.label}
      </span>
      <div
        role="meter"
        aria-label={`${providerName} ${window.label} limit used`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(window.usedPercent)}
        data-tone={tone}
        className="h-1.5 overflow-hidden rounded-full bg-fg/10"
      >
        <div
          className={cn("h-full rounded-full", FILL_TONE[tone])}
          style={{ width: `${window.usedPercent > 0 ? Math.max(window.usedPercent, 2) : 0}%` }}
        />
      </div>
      <span className={cn("text-right text-meta font-medium tabular-nums", TEXT_TONE[tone])}>
        {formatQuotaPercent(window.remainingPercent)} left
      </span>
      {countdown !== null && (
        <span className="col-start-2 text-meta text-fg-muted tabular-nums">{countdown}</span>
      )}
    </div>
  );
}

function ProviderLimits({
  snapshot,
  nowMs,
}: {
  readonly snapshot: ProviderUsageLimitSnapshot;
  readonly nowMs: number;
}) {
  return (
    <div className="space-y-3 px-4 py-3.5" data-provider-limits={snapshot.providerKind}>
      <div className="flex min-w-0 items-center gap-2">
        <BrandLogo brand={snapshot.providerKind} className="size-[0.9375rem] shrink-0" />
        <span className="truncate text-body font-medium text-fg">{snapshot.providerName}</span>
        {snapshot.status === "exhausted" && (
          <span className="ml-auto shrink-0 text-meta font-medium text-danger">Limit reached</span>
        )}
      </div>
      {snapshot.windows.map((window) => (
        <UsageLimitMeter
          key={window.id}
          providerName={snapshot.providerName}
          window={window}
          nowMs={nowMs}
        />
      ))}
      {snapshot.message !== undefined && (
        <p className="text-meta text-fg-muted">{snapshot.message}</p>
      )}
    </div>
  );
}

export function UsageLimitsList({
  report,
  nowMs,
}: {
  readonly report: UsageLimitsReport;
  readonly nowMs: number;
}) {
  return (
    <>
      {report.providers.map((snapshot) => (
        <ProviderLimits key={snapshot.providerId} snapshot={snapshot} nowMs={nowMs} />
      ))}
    </>
  );
}

export function UsageLimitBars() {
  const limits = useUsageLimits();
  const nowMs = useLiveNow(limits.kind === "ready");
  if (limits.kind === "ready" && limits.report.providers.length === 0) return null;

  const refresh = (
    <Button
      variant="ghost"
      size="icon"
      aria-label="Refresh plan limits"
      aria-busy={limits.kind === "ready" && limits.refreshing}
      onClick={() => void loadUsageLimits(true)}
      className="size-7"
    >
      <Icon icon={RefreshIcon} />
    </Button>
  );

  return (
    <SettingsGroup title="Plan limits" action={refresh}>
      {limits.kind === "ready" && <UsageLimitsList report={limits.report} nowMs={nowMs} />}
      {limits.kind === "loading" && (
        <p className="px-4 py-3.5 text-meta text-fg-muted">Checking plan limits…</p>
      )}
      {limits.kind === "error" && (
        <p className="px-4 py-3.5 text-meta text-danger">{limits.message}</p>
      )}
    </SettingsGroup>
  );
}
