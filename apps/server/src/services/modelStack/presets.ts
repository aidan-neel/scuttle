import {
  MODEL_STACK_POLICIES,
  MODEL_STACK_PRESET_IDS,
  type ModelSelection,
  type ModelStackPresetId,
  type ModelStackPresetPreview,
  type ModelTierConfig,
  type ProviderKind,
  type ProviderSnapshot,
  type ProviderUsageLimitSnapshot,
  REVIEW_LIMITS,
  reviewGroupError,
  reviewVendor,
} from "@scuttle/contracts";
import { isAntigravityInstance } from "../../providers/antigravityPolicy.ts";
import { accountHeadroomPercent, sharesQuotaPool } from "../usage/limits/quotaPools.ts";
import { type ModelClass, modelClass, pickModel } from "./modelClasses.ts";

type Limits = ReadonlyArray<ProviderUsageLimitSnapshot>;
type Accounts = ReadonlyArray<ProviderSnapshot>;

const QUALITY_ORDER: ReadonlyArray<ProviderKind> = [
  "claude",
  "codex",
  "antigravity",
  "cursor",
  "opencode",
  "devin",
  "mistral-vibe",
  "muse",
];
const COST_ORDER: ReadonlyArray<ProviderKind> = [
  "muse",
  "opencode",
  "mistral-vibe",
  "claude",
  "codex",
  "antigravity",
  "cursor",
  "devin",
];

const MAX_PANEL_SEATS = 3;
const SPENT_PERCENT = 5;

const byKind = (order: ReadonlyArray<ProviderKind>) => (a: ProviderSnapshot, b: ProviderSnapshot) =>
  order.indexOf(a.kind) - order.indexOf(b.kind);

/** Only Antigravity threads may hand work to Antigravity, so it fills seats only when alone. */
export const presetAccounts = (providers: ReadonlyArray<ProviderSnapshot>): Accounts => {
  const ready = providers.filter(
    (provider) => provider.enabled && provider.status === "ready" && provider.models.length > 0,
  );
  const open = ready.filter((provider) => !isAntigravityInstance(provider));
  return open.length > 0 ? open : ready;
};

export const distinctPools = (accounts: Accounts, limits: Limits): Accounts =>
  accounts.reduce<ReadonlyArray<ProviderSnapshot>>(
    (kept, account) =>
      kept.some((other) => sharesQuotaPool(other, account, limits)) ? kept : [...kept, account],
    [],
  );

const seat = (account: ProviderSnapshot | undefined, wanted: ModelClass, apex = false) =>
  account ? pickModel(account, wanted, { effort: "high", apex }) : undefined;

/** One frontier seat per vendor, other vendors first so the first reviewer never shares the lead's. */
const reviewSeats = (
  accounts: Accounts,
  lead: ModelSelection | undefined,
  max: number,
): ReadonlyArray<ModelSelection> => {
  const leadVendor = lead ? reviewVendor(lead) : undefined;
  const seats = new Map<string, ModelSelection>();
  for (const account of accounts) {
    const pick = seat(account, "frontier");
    if (!pick) continue;
    const vendor = reviewVendor(pick) ?? pick.providerKind;
    if (!seats.has(vendor)) seats.set(vendor, pick);
  }
  return [...seats]
    .toSorted(([a], [b]) => Number(a === leadVendor) - Number(b === leadVendor))
    .slice(0, max)
    .map(([, selection]) => selection);
};

const group = (
  kind: "panel" | "council",
  seats: ReadonlyArray<ModelSelection>,
): Pick<ModelTierConfig, "panel" | "council"> =>
  reviewGroupError(kind, seats) === null ? { [kind]: seats } : {};

const sizes = (
  picks: Readonly<Record<"medium" | "high" | "ultra", ModelSelection | undefined>>,
): ModelTierConfig => ({
  ...(picks.medium ? { medium: picks.medium } : {}),
  ...(picks.high ? { high: picks.high } : {}),
  ...(picks.ultra ? { ultra: picks.ultra } : {}),
});

const withQuotaFirst = (accounts: Accounts, limits: Limits): Accounts => {
  const spent = (account: ProviderSnapshot) =>
    Number(accountHeadroomPercent(account.id, limits) < SPENT_PERCENT);
  return accounts.toSorted((a, b) => spent(a) - spent(b));
};

const bestQuality = (accounts: Accounts, limits: Limits): ModelTierConfig => {
  const ranked = withQuotaFirst(accounts.toSorted(byKind(QUALITY_ORDER)), limits);
  const lead = ranked[0];
  const high = seat(lead, "frontier");
  const councilSeats = reviewSeats(ranked, high, REVIEW_LIMITS.council.max);
  return {
    budget: "large",
    ...sizes({ medium: seat(lead, "strong"), high, ultra: seat(lead, "frontier", true) }),
    ...group("panel", councilSeats.slice(0, MAX_PANEL_SEATS)),
    ...group("council", councilSeats),
  };
};

const stretchQuotas = (accounts: Accounts, limits: Limits): ModelTierConfig => {
  const roomiest = accounts
    .toSorted(byKind(QUALITY_ORDER))
    .toSorted(
      (a, b) => accountHeadroomPercent(b.id, limits) - accountHeadroomPercent(a.id, limits),
    );
  const pools = distinctPools(roomiest, limits);
  const lead = pools[0];
  const second = pools[1] ?? lead;
  const high = seat(lead, "frontier");
  return {
    budget: "medium",
    ...sizes({
      medium: seat(second, "fast"),
      high,
      ultra: seat(pools[2] ?? second, "frontier"),
    }),
    ...group("panel", reviewSeats(pools, high, REVIEW_LIMITS.panel.min)),
  };
};

const fastCheap = (accounts: Accounts, limits: Limits): ModelTierConfig => {
  const cheapest = withQuotaFirst(accounts.toSorted(byKind(COST_ORDER)), limits);
  const worker =
    cheapest.find((account) => account.models.some((model) => modelClass(model.slug) === "fast")) ??
    cheapest[0];
  const lead = withQuotaFirst(accounts.toSorted(byKind(QUALITY_ORDER)), limits)[0];
  return {
    budget: "small",
    ...sizes({
      medium: seat(worker, "fast"),
      high: seat(lead, "strong"),
      ultra: seat(lead, "frontier"),
    }),
  };
};

const BUILDERS: Readonly<
  Record<ModelStackPresetId, (accounts: Accounts, limits: Limits) => ModelTierConfig>
> = {
  "best-quality": bestQuality,
  "stretch-quotas": stretchQuotas,
  "fast-cheap": fastCheap,
};

export const buildModelStackPresets = (
  providers: ReadonlyArray<ProviderSnapshot>,
  limits: Limits,
): ReadonlyArray<ModelStackPresetPreview> => {
  const accounts = presetAccounts(providers);
  if (accounts.length === 0) return [];
  const quotaPools = distinctPools(accounts, limits).length;
  return MODEL_STACK_PRESET_IDS.map((id) => ({
    id,
    config: BUILDERS[id](accounts, limits),
    policy: MODEL_STACK_POLICIES[id],
    quotaPools,
  }));
};
