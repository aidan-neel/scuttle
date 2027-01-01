import type {
  EffortLevel,
  ModelSelection,
  ProviderKind,
  ProviderModel,
  ProviderSnapshot,
} from "@scuttle/contracts";

export type ModelClass = "fast" | "strong" | "frontier";

const FAST = /haiku|(?<!ge)mini|flash|luna|nano|lite|small|fast|ember|spark/;
const APEX = /fable|astra|carbon/;
const FRONTIER = /fable|opus|astra|sol|carbon|ultra|wonder|-pro\b|large|grok-\d/;
const VERSION = /(?<!\d)(\d{1,2})(?:[.-](\d{1,2}))?(?!\d)/;

const EFFORT_ORDER: ReadonlyArray<EffortLevel> = ["low", "medium", "high", "xhigh", "max"];

const baseName = (slug: string): string => slug.slice(slug.lastIndexOf("/") + 1).toLowerCase();

export const modelClass = (slug: string): ModelClass => {
  const name = baseName(slug);
  if (FAST.test(name)) return "fast";
  return FRONTIER.test(name) ? "frontier" : "strong";
};

const version = (slug: string): number => {
  const match = VERSION.exec(baseName(slug));
  return match ? Number(match[1]) * 100 + Number(match[2] ?? 0) : 0;
};

const effortAtMost = (model: ProviderModel, wanted: EffortLevel): EffortLevel | undefined => {
  const limit = EFFORT_ORDER.indexOf(wanted);
  return EFFORT_ORDER.slice(0, limit + 1)
    .toReversed()
    .find((level) => model.efforts.includes(level));
};

const MULTI_VENDOR_KINDS: ReadonlySet<ProviderKind> = new Set(["opencode", "devin", "cursor"]);

/** Versions only compare within one vendor, so an aggregator's own default goes first. */
const newestFirst = (provider: ProviderSnapshot) => (a: ProviderModel, b: ProviderModel) => {
  if (MULTI_VENDOR_KINDS.has(provider.kind)) {
    const isDefault = (model: ProviderModel) =>
      Number(model.slug === provider.defaultModel || model.isDefault === true);
    const byDefault = isDefault(b) - isDefault(a);
    if (byDefault !== 0) return byDefault;
  }
  return version(b.slug) - version(a.slug);
};

const PREFERENCES: Readonly<Record<ModelClass, ReadonlyArray<ModelClass>>> = {
  fast: ["fast", "strong", "frontier"],
  strong: ["strong", "frontier", "fast"],
  frontier: ["frontier", "strong", "fast"],
};

/** The newest model of the wanted class on one account, or the nearest class it offers. */
export const pickModel = (
  provider: ProviderSnapshot,
  wanted: ModelClass,
  options: { readonly effort: EffortLevel; readonly apex?: boolean },
): ModelSelection | undefined => {
  for (const candidateClass of PREFERENCES[wanted]) {
    const models = provider.models
      .filter((model) => modelClass(model.slug) === candidateClass)
      .toSorted(newestFirst(provider));
    const apex = options.apex ? models.find((model) => APEX.test(baseName(model.slug))) : undefined;
    const model = apex ?? models[0];
    if (!model) continue;
    const effort = effortAtMost(model, options.effort);
    return {
      providerId: provider.id,
      providerKind: provider.kind,
      model: model.slug,
      ...(effort ? { effort } : {}),
    };
  }
  return undefined;
};
