import { Popover } from "@base-ui/react/popover";
import type { ProviderUsageLimitSnapshot } from "@scuttle/contracts";
import {
  formatQuotaPercent,
  type QuotaTone,
  quotaTone,
} from "@/components/settings/limits/limitsModel.ts";
import { POPUP_SURFACE_CLASS } from "@/components/ui/popupSurface.ts";
import { useMinuteNow } from "@/lib/liveClock.ts";
import { useUsageLimits } from "@/lib/usageLimits.ts";
import { cn } from "@/lib/utils";
import { QuotaAccountList } from "./QuotaAccountList.tsx";
import { quotaAccounts, quotaSummary } from "./quotaGauge.ts";

const RADIUS = 6;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const ARC = { cx: 8, cy: 8, r: RADIUS, fill: "none", strokeWidth: 2 } as const;

const TONE: Record<QuotaTone, string> = {
  ok: "text-fg-muted",
  warning: "text-warning",
  danger: "text-danger",
};

interface QuotaPillProps {
  readonly compact?: boolean;
  /** Which way the popover opens from the pill. */
  readonly side?: "top" | "bottom";
  readonly className?: string;
}

/** Renders nothing until a connected account reports plan limits. */
export function QuotaPill(props: QuotaPillProps) {
  const limits = useUsageLimits();
  const nowMs = useMinuteNow();
  if (limits.kind !== "ready") return null;

  return <QuotaPillView {...props} providers={limits.report.providers} nowMs={nowMs} />;
}

export function QuotaPillView({
  providers,
  nowMs,
  side = "top",
  compact = false,
  className,
}: QuotaPillProps & {
  readonly providers: ReadonlyArray<ProviderUsageLimitSnapshot>;
  readonly nowMs: number;
}) {
  const accounts = quotaAccounts(providers, nowMs);
  const [tightest] = accounts;
  if (tightest === undefined) return null;

  const { usedPercent } = tightest.tightest;

  return (
    <Popover.Root>
      <Popover.Trigger
        openOnHover
        delay={120}
        aria-label={quotaSummary(tightest)}
        data-quota-gauge=""
        className={cn(
          "flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-row px-1.5 text-meta tabular-nums outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-fg/4 focus-visible:shadow-focus data-popup-open:bg-fg/4",
          TONE[quotaTone(usedPercent)],
          compact && "size-6 justify-center p-0 @min-[18rem]:size-7",
          className,
        )}
      >
        <svg viewBox="0 0 16 16" aria-hidden className="size-3.5 shrink-0 -rotate-90">
          <circle {...ARC} className="stroke-fg/12" />
          <circle
            {...ARC}
            strokeLinecap="round"
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={CIRCUMFERENCE * (1 - Math.min(usedPercent, 100) / 100)}
            className="stroke-current"
          />
        </svg>
        {!compact && formatQuotaPercent(usedPercent)}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side={side} align="start" sideOffset={8} className="z-50 outline-none">
          <Popover.Popup
            aria-label="Plan limits"
            className={cn(
              POPUP_SURFACE_CLASS,
              "max-h-(--available-height) w-[min(20rem,calc(100vw-1.5rem))] overflow-y-auto p-4",
            )}
          >
            <QuotaAccountList accounts={accounts} nowMs={nowMs} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
