import type {
  ProviderKind,
  ProviderUsageLimitSnapshot,
  UsageLimitStatus,
  UsageLimitWindow,
} from "@scuttle/contracts";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { formatRelativeAge } from "@/lib/format.ts";
import { cn } from "@/lib/utils";
import { SettingsGroup } from "../primitives.tsx";
import { PROVIDER_META } from "../usage/usageFormat.ts";
import {
  formatQuotaPercent,
  formatResetCountdown,
  formatResetTime,
  groupProviderLimits,
  limitWindowTitle,
  type QuotaTone,
  quotaTone,
  settleProviderLimits,
} from "./limitsModel.ts";

const TEXT_TONE: Record<QuotaTone, string> = {
  ok: "text-fg",
  warning: "text-warning",
  danger: "text-danger",
};

const FILL_TONE: Record<QuotaTone, string> = {
  ok: "",
  warning: "bg-warning",
  danger: "bg-danger",
};

const STATUS_BADGE: Record<UsageLimitStatus, { label: string; className: string } | null> = {
  ok: null,
  warning: { label: "Running low", className: "bg-warning/12 text-warning" },
  exhausted: { label: "Limit reached", className: "bg-danger/12 text-danger" },
  unavailable: { label: "Unavailable", className: "bg-fg/[0.06] text-fg-muted" },
};

const MIN_VISIBLE_FILL_PERCENT = 1.5;
const NOT_REPORTED = "This provider doesn't report plan limits.";

export function ProviderLimitsList({
  providers,
  nowMs,
}: {
  readonly providers: ReadonlyArray<ProviderUsageLimitSnapshot>;
  readonly nowMs: number;
}) {
  const { metered, unmetered } = groupProviderLimits(
    providers.map((snapshot) => settleProviderLimits(snapshot, nowMs)),
  );

  return (
    <>
      {metered.map((snapshot) => (
        <ProviderLimitsCard key={snapshot.providerId} snapshot={snapshot} nowMs={nowMs} />
      ))}
      {unmetered.length > 0 && (
        <SettingsGroup title={metered.length > 0 ? "Other providers" : "Providers"}>
          {unmetered.map((snapshot) => (
            <UnmeteredProviderRow key={snapshot.providerId} snapshot={snapshot} />
          ))}
        </SettingsGroup>
      )}
    </>
  );
}

function ProviderLimitsCard({
  snapshot,
  nowMs,
}: {
  readonly snapshot: ProviderUsageLimitSnapshot;
  readonly nowMs: number;
}) {
  const badge = STATUS_BADGE[snapshot.status];
  const age = formatRelativeAge(snapshot.updatedAt, nowMs);

  return (
    <SettingsGroup>
      <div className="flex items-center gap-3 px-4 py-3">
        <span skullet-block="" className="inline-flex size-5 shrink-0 rounded-[5px]">
          <BrandLogo brand={snapshot.providerKind} className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-body font-medium text-fg">{snapshot.providerName}</h2>
          {age !== "" && (
            <p className="text-meta text-fg-muted tabular-nums">
              {age === "now" ? "Updated just now" : `Updated ${age} ago`}
            </p>
          )}
        </div>
        {badge !== null && (
          <span
            className={cn(
              "shrink-0 rounded-chip px-2 py-0.5 text-meta font-medium whitespace-nowrap",
              badge.className,
            )}
          >
            {badge.label}
          </span>
        )}
      </div>
      {snapshot.windows.map((window) => (
        <LimitWindowRow
          key={window.id}
          providerKind={snapshot.providerKind}
          providerName={snapshot.providerName}
          window={window}
          nowMs={nowMs}
        />
      ))}
      {snapshot.message !== undefined && (
        <p className="px-4 py-3 text-meta text-fg-muted">{snapshot.message}</p>
      )}
    </SettingsGroup>
  );
}

function LimitWindowRow({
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
  const tone = quotaTone(window.usedPercent);
  const title = limitWindowTitle(window);
  const countdown = formatResetCountdown(window.resetsAt, nowMs);
  const resetTime = formatResetTime(window.resetsAt, nowMs);
  const fillPercent =
    window.remainingPercent > 0 ? Math.max(window.remainingPercent, MIN_VISIBLE_FILL_PERCENT) : 0;

  return (
    <div className="px-4 py-3.5 tabular-nums">
      <div className="flex items-baseline justify-between gap-3">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="shrink-0 text-body text-fg">{title}</span>
          {title !== window.label && (
            <span className="truncate rounded-chip bg-fg/[0.06] px-1.5 py-px text-meta text-fg-muted">
              {window.label}
            </span>
          )}
        </div>
        <span className={cn("shrink-0 text-body font-medium", TEXT_TONE[tone])}>
          {window.status === "exhausted"
            ? "None left"
            : `${formatQuotaPercent(window.remainingPercent)} left`}
        </span>
      </div>
      <div
        role="meter"
        aria-label={`${providerName} ${window.label} remaining`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(window.remainingPercent)}
        aria-valuetext={`${formatQuotaPercent(window.remainingPercent)} left`}
        data-tone={tone}
        skullet-block=""
        className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-fg/10"
      >
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-300 ease-out-quint",
            FILL_TONE[tone],
          )}
          style={{
            width: `${fillPercent}%`,
            ...(tone === "ok" ? { backgroundColor: PROVIDER_META[providerKind].color } : {}),
          }}
        />
      </div>
      <div className="mt-1.5 flex flex-wrap justify-between gap-x-3 gap-y-0.5 text-meta text-fg-muted">
        <span>{formatQuotaPercent(window.usedPercent)} used</span>
        {countdown !== null && window.resetsAt !== undefined && (
          <time dateTime={window.resetsAt}>
            {countdown}
            {resetTime !== null && <span className="text-fg-faint"> · {resetTime}</span>}
          </time>
        )}
      </div>
    </div>
  );
}

function UnmeteredProviderRow({ snapshot }: { readonly snapshot: ProviderUsageLimitSnapshot }) {
  return (
    <div className="flex items-start gap-3 px-4 py-3">
      <span skullet-block="" className="mt-0.5 inline-flex size-4 shrink-0 rounded-[4px]">
        <BrandLogo brand={snapshot.providerKind} className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-body text-fg">{snapshot.providerName}</div>
        <p className="mt-0.5 text-label text-fg-muted">{snapshot.message ?? NOT_REPORTED}</p>
      </div>
    </div>
  );
}
