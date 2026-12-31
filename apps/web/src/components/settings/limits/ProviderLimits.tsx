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
import {
  formatQuotaPercent,
  formatRemaining,
  formatResetCountdown,
  formatResetTime,
  groupProviderLimits,
  limitWindowTitle,
  quotaTone,
  settleProviderLimits,
} from "./limitsModel.ts";
import { QUOTA_TEXT_TONE, QuotaMeter } from "./QuotaMeter.tsx";

const STATUS_BADGE: Record<UsageLimitStatus, { label: string; className: string } | null> = {
  ok: null,
  warning: { label: "Running low", className: "bg-warning/12 text-warning" },
  exhausted: { label: "Limit reached", className: "bg-danger/12 text-danger" },
  unavailable: { label: "Unavailable", className: "bg-fg/[0.06] text-fg-muted" },
};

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
    <div className="flex flex-col gap-3">
      {metered.map((snapshot) => (
        <ProviderLimitsCard key={snapshot.providerId} snapshot={snapshot} nowMs={nowMs} />
      ))}
      {unmetered.length > 0 && (
        <SettingsGroup>
          {unmetered.map((snapshot) => (
            <UnmeteredProviderRow key={snapshot.providerId} snapshot={snapshot} />
          ))}
        </SettingsGroup>
      )}
    </div>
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
      <div className="flex h-11 items-center gap-2.5 px-4">
        <span skullet-block="" className="inline-flex size-5 shrink-0 rounded-[5px]">
          <BrandLogo brand={snapshot.providerKind} className="size-5" />
        </span>
        <h2 className="min-w-0 truncate text-body font-medium text-fg">{snapshot.providerName}</h2>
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
        {age !== "" && (
          <p className="ml-auto shrink-0 text-meta text-fg-muted tabular-nums">
            {age === "now" ? "Updated just now" : `Updated ${age} ago`}
          </p>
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
        <p className="px-4 pt-1 pb-3 text-label text-pretty text-fg-muted">{snapshot.message}</p>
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

  return (
    <div className="px-4 py-3 tabular-nums">
      <div className="flex items-baseline justify-between gap-3">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="shrink-0 text-body text-fg">{title}</span>
          {title !== window.label && (
            <span className="truncate text-meta text-fg-muted">{window.label}</span>
          )}
        </div>
        <span className={cn("shrink-0 text-body font-medium", QUOTA_TEXT_TONE[tone])}>
          {formatRemaining(window)}
        </span>
      </div>
      <QuotaMeter
        label={`${providerName} ${window.label} remaining`}
        window={window}
        providerKind={providerKind}
        className="mt-2 h-1.5"
      />
      <div className="mt-1.5 flex flex-wrap justify-between gap-x-3 gap-y-0.5 text-meta text-fg-muted">
        <span>{formatQuotaPercent(window.usedPercent)} used</span>
        {countdown !== null && window.resetsAt !== undefined && (
          <time dateTime={window.resetsAt} className="flex gap-2">
            <span>{countdown}</span>
            {resetTime !== null && <span className="text-fg-faint">{resetTime}</span>}
          </time>
        )}
      </div>
    </div>
  );
}

function UnmeteredProviderRow({ snapshot }: { readonly snapshot: ProviderUsageLimitSnapshot }) {
  return (
    <div className="flex items-start gap-2.5 px-4 py-3">
      <span skullet-block="" className="inline-flex size-5 shrink-0 rounded-[5px]">
        <BrandLogo brand={snapshot.providerKind} className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-body font-medium text-fg">{snapshot.providerName}</div>
        <p className="mt-0.5 text-label text-pretty text-fg-muted">
          {snapshot.message ?? NOT_REPORTED}
        </p>
      </div>
    </div>
  );
}
