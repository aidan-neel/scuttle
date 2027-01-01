import {
  mostConstrainedWindow,
  type ProviderUsageLimitSnapshot,
  type UsageLimitWindow,
} from "@scuttle/contracts";
import {
  formatQuotaPercent,
  groupProviderLimits,
  settleProviderLimits,
} from "@/components/settings/limits/limitsModel.ts";

export interface QuotaAccount {
  readonly snapshot: ProviderUsageLimitSnapshot;
  readonly tightest: UsageLimitWindow;
}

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
      return [{ snapshot, tightest }];
    })
    .toSorted((a, b) => b.tightest.usedPercent - a.tightest.usedPercent);

export const quotaSummary = ({ snapshot, tightest }: QuotaAccount): string =>
  `Plan limits: ${snapshot.providerName} ${tightest.label}, ${formatQuotaPercent(tightest.usedPercent)} used`;
