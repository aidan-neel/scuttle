import {
  type ModelSelection,
  type ProviderUsageLimitSnapshot,
  windowLimitsModel,
} from "@scuttle/contracts";
import {
  composerQuotaWindow,
  formatQuotaPercent,
  formatResetCountdown,
  quotaTone,
  settleProviderLimits,
} from "@/components/settings/limits/limitsModel.ts";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { useLiveNow } from "@/lib/liveClock.ts";
import { useUsageLimits } from "@/lib/usageLimits.ts";
import { cn } from "@/lib/utils";
import { COMPOSER_CONTROL } from "@/components/ui/composerControl.ts";

export function ComposerQuotaChipView({
  snapshot: report,
  model,
  nowMs,
}: {
  readonly snapshot: ProviderUsageLimitSnapshot | undefined;
  readonly model: string;
  readonly nowMs: number;
}) {
  const snapshot = report === undefined ? undefined : settleProviderLimits(report, nowMs);
  const pressing = composerQuotaWindow(snapshot, model);
  if (snapshot === undefined || pressing === undefined) return null;

  const danger = quotaTone(pressing.usedPercent) === "danger";
  const exhausted = pressing.status === "exhausted";
  const windows = snapshot.windows.filter((window) => windowLimitsModel(window, model));
  const details = (
    <span className="flex flex-col gap-0.5 tabular-nums">
      <span className="font-medium">{snapshot.providerName} plan limits</span>
      {windows.map((window) => {
        const countdown = formatResetCountdown(window.resetsAt, nowMs);
        return (
          <span key={window.id}>
            {window.label}: {formatQuotaPercent(window.remainingPercent)} left
            {countdown === null ? "" : ` · ${countdown}`}
          </span>
        );
      })}
    </span>
  );

  return (
    <Tooltip content={details} side="top">
      <span
        tabIndex={0}
        data-composer-quota={danger ? "danger" : "warning"}
        aria-label={`${snapshot.providerName} ${pressing.label} limit: ${formatQuotaPercent(pressing.remainingPercent)} left`}
        className={cn(
          COMPOSER_CONTROL,
          "flex shrink-0 cursor-default items-center gap-1.5 text-label whitespace-nowrap tabular-nums outline-none focus-visible:shadow-focus",
          danger ? "text-danger" : "text-fg-muted",
        )}
      >
        <span
          aria-hidden
          className={cn("size-1.5 rounded-full", danger ? "bg-danger" : "bg-warning")}
        />
        {exhausted
          ? `${pressing.label} limit reached`
          : `${formatQuotaPercent(pressing.remainingPercent)} left`}
      </span>
    </Tooltip>
  );
}

export function ComposerQuotaChip({ selection }: { readonly selection: ModelSelection }) {
  const limits = useUsageLimits();
  const snapshot =
    limits.kind === "ready"
      ? limits.report.providers.find((entry) => entry.providerId === selection.providerId)
      : undefined;
  const visible = composerQuotaWindow(snapshot, selection.model) !== undefined;
  const nowMs = useLiveNow(visible);

  return <ComposerQuotaChipView snapshot={snapshot} model={selection.model} nowMs={nowMs} />;
}
