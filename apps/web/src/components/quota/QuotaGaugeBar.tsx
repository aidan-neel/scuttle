import { Popover } from "@base-ui/react/popover";
import type { ProviderUsageLimitSnapshot } from "@scuttle/contracts";
import { QuotaMeter } from "@/components/settings/limits/QuotaMeter.tsx";
import { BrandLogo } from "@/components/ui/BrandLogo.tsx";
import { POPUP_SURFACE_CLASS } from "@/components/ui/popupSurface.ts";
import { useMinuteNow } from "@/lib/liveClock.ts";
import { useUsageLimits } from "@/lib/usageLimits.ts";
import { cn } from "@/lib/utils";
import { QuotaAccountList } from "./QuotaAccountList.tsx";
import { quotaAccounts, quotaSummary } from "./quotaGauge.ts";

const MAX_TRIGGER_ACCOUNTS = 3;

/** Renders nothing until a connected account reports plan limits. */
export function QuotaGaugeBar({ className }: { readonly className?: string }) {
  const limits = useUsageLimits();
  const nowMs = useMinuteNow();
  if (limits.kind !== "ready") return null;

  return (
    <QuotaGaugeBarView providers={limits.report.providers} nowMs={nowMs} className={className} />
  );
}

export function QuotaGaugeBarView({
  providers,
  nowMs,
  className,
}: {
  readonly providers: ReadonlyArray<ProviderUsageLimitSnapshot>;
  readonly nowMs: number;
  readonly className?: string | undefined;
}) {
  const accounts = quotaAccounts(providers, nowMs);
  const [tightest] = accounts;
  if (tightest === undefined) return null;

  return (
    <Popover.Root>
      <Popover.Trigger
        openOnHover
        delay={120}
        aria-label={quotaSummary(tightest)}
        data-quota-gauge=""
        className={cn(
          "flex h-8 shrink-0 cursor-pointer items-center gap-3 rounded-control px-2 outline-none transition-[background-color,box-shadow] duration-(--dur-hover) ease-hover hover:bg-(--wash) focus-visible:shadow-focus",
          className,
        )}
      >
        {accounts.slice(0, MAX_TRIGGER_ACCOUNTS).map(({ snapshot, bars }) => (
          <span key={snapshot.providerId} aria-hidden className="flex items-center gap-1.5">
            <BrandLogo brand={snapshot.providerKind} className="size-4 shrink-0" />
            <span className="flex w-8 flex-col gap-[3px]">
              {bars.map((window) => (
                <QuotaMeter
                  key={window.id}
                  label={`${snapshot.providerName} ${window.label} remaining`}
                  window={window}
                  providerKind={snapshot.providerKind}
                  className={cn("h-[3px]", window.status === "exhausted" && "bg-danger/60")}
                />
              ))}
            </span>
          </span>
        ))}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" align="start" sideOffset={8} className="z-50 outline-none">
          <Popover.Popup
            aria-label="Plan limits"
            className={cn(
              POPUP_SURFACE_CLASS,
              "scrollbar-thin max-h-(--available-height) w-[min(20rem,calc(100vw-1.5rem))] overflow-y-auto p-4",
            )}
          >
            <QuotaAccountList accounts={accounts} nowMs={nowMs} />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
