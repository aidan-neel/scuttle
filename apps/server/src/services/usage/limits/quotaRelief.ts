import {
  MODEL_TIER_SIZES,
  type ModelSelection,
  type ProviderSnapshot,
  type ProviderUsageLimitSnapshot,
  type QuotaHandoff,
  type ResolvedModelTiers,
  reviewVendor,
  slotValue,
} from "@scuttle/contracts";
import { isAntigravityInstance } from "../../../providers/antigravityPolicy.ts";
import { modelClass, pickModel } from "../../modelStack/modelClasses.ts";
import { selectionQuotaPressure } from "./quotaFallback.ts";
import { accountHeadroomPercent, sharesQuotaPool } from "./quotaPools.ts";

export interface QuotaRelief {
  readonly kind: QuotaHandoff["relief"];
  readonly selection: ModelSelection;
}

/**
 * Finds a model that spends from another account. A different model on the capped account is never
 * relief, because both draw on the same weekly allowance.
 */
export const pickQuotaRelief = (input: {
  readonly from: ModelSelection;
  readonly providers: ReadonlyArray<ProviderSnapshot>;
  readonly limits: ReadonlyArray<ProviderUsageLimitSnapshot>;
  readonly tiers: ResolvedModelTiers;
  readonly minRemainingPercent: number;
  /** Accounts this thread already ran dry since it last finished a turn. */
  readonly leftProviderIds?: ReadonlyArray<string>;
}): QuotaRelief | undefined => {
  const { from, providers, limits, tiers } = input;
  const current = providers.find((provider) => provider.id === from.providerId);
  if (!current) return undefined;

  const left = providers.filter((provider) => input.leftProviderIds?.includes(provider.id));
  const spent = [current, ...left];
  const mayUseAntigravity = isAntigravityInstance(current);
  const accounts = providers
    .filter(
      (provider) =>
        provider.enabled &&
        provider.status === "ready" &&
        (mayUseAntigravity || !isAntigravityInstance(provider)) &&
        !spent.some((other) => sharesQuotaPool(other, provider, limits)),
    )
    .toSorted(
      (a, b) => accountHeadroomPercent(b.id, limits) - accountHeadroomPercent(a.id, limits),
    );

  const sameModel = accounts
    .filter(
      (account) =>
        account.kind === from.providerKind &&
        account.models.some((model) => model.slug === from.model),
    )
    .map((account): ModelSelection => ({ ...from, providerId: account.id }));
  const wanted = modelClass(from.model);
  const seats = MODEL_TIER_SIZES.toReversed().flatMap((size) => slotValue(tiers.sizes[size]) ?? []);
  const nearest = accounts.flatMap(
    (account) => pickModel(account, wanted, { effort: from.effort ?? "high" }) ?? [],
  );
  const others = [...seats, ...nearest].toSorted(
    (a, b) => Number(modelClass(b.model) === wanted) - Number(modelClass(a.model) === wanted),
  );

  const selection = [...sameModel, ...others].find(
    (candidate) =>
      accounts.some((account) => account.id === candidate.providerId) &&
      selectionQuotaPressure(candidate, limits, input.minRemainingPercent) === undefined,
  );
  if (!selection) return undefined;
  return {
    kind: reviewVendor(selection) === reviewVendor(from) ? "account" : "vendor",
    selection,
  };
};
