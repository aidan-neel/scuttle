import type { ProviderKind, UsageLimitWindow } from "@scuttle/contracts";
import { cn } from "@/lib/utils";
import { PROVIDER_META } from "../usage/usageFormat.ts";
import { formatQuotaPercent, type QuotaTone, quotaTone } from "./limitsModel.ts";

export const QUOTA_TEXT_TONE: Record<QuotaTone, string> = {
  ok: "text-fg",
  warning: "text-warning",
  danger: "text-danger",
};

const FILL_TONE: Record<QuotaTone, string> = {
  ok: "",
  warning: "bg-warning",
  danger: "bg-danger",
};

const MIN_VISIBLE_FILL_PERCENT = 1.5;

export function QuotaMeter({
  label,
  window,
  providerKind,
  className,
}: {
  readonly label: string;
  readonly window: UsageLimitWindow;
  readonly providerKind: ProviderKind;
  readonly className?: string;
}) {
  const tone = quotaTone(window.usedPercent);
  const fillPercent =
    window.remainingPercent > 0 ? Math.max(window.remainingPercent, MIN_VISIBLE_FILL_PERCENT) : 0;

  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(window.remainingPercent)}
      aria-valuetext={`${formatQuotaPercent(window.remainingPercent)} left`}
      data-tone={tone}
      skullet-block=""
      className={cn("overflow-hidden rounded-full bg-fg/10", className)}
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
  );
}
