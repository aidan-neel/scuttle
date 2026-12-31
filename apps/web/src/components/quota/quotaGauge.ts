import {
  mostConstrainedWindow,
  type ProviderUsageLimitSnapshot,
  type UsageLimitWindow,
} from "@scuttle/contracts";
import {
  formatRemaining,
  groupProviderLimits,
  settleProviderLimits,
} from "@/components/settings/limits/limitsModel.ts";

export interface QuotaAccount {
  readonly snapshot: ProviderUsageLimitSnapshot;
  readonly tightest: UsageLimitWindow;
  /** The bars that fit in the trigger: the fullest 5-hour window, then the fullest weekly one. */
  readonly bars: ReadonlyArray<UsageLimitWindow>;
}

const triggerBars = (
  windows: ReadonlyArray<UsageLimitWindow>,
  tightest: UsageLimitWindow,
): ReadonlyArray<UsageLimitWindow> => {
  const bars = (["session", "weekly"] as const).flatMap(
    (kind) => mostConstrainedWindow(windows.filter((window) => window.kind === kind)) ?? [],
  );
  return bars.length > 0 ? bars : [tightest];
};

/** Accounts that report limits, the one closest to its cap first. */
export const quotaAccounts = (
  providers: ReadonlyArray<ProviderUsageLimitSnapshot>,
  nowMs: number,
): ReadonlyArray<QuotaAccount> =>
  groupProviderLimits(providers)
    .metered.flatMap((report) => {
      const snapshot = settleProviderLimits(report, nowMs);
      const tightest = mostConstrainedWindow(snapshot.windows);
      if (tightest === undefined) return [];
      return [{ snapshot, tightest, bars: triggerBars(snapshot.windows, tightest) }];
    })
    .toSorted((a, b) => b.tightest.usedPercent - a.tightest.usedPercent);

export const quotaSummary = ({ snapshot, tightest }: QuotaAccount): string =>
  `Plan limits: ${snapshot.providerName} ${tightest.label}, ${formatRemaining(tightest)}`;
