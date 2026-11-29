import type { ProviderModel, ProviderSnapshot } from "@scuttle/contracts";

export const DEFAULT_MODEL_CAP = 8;

export interface CapabilitiesViewArgs {
  readonly providerId?: string | undefined;
  readonly modelQuery?: string | undefined;
  readonly includeUnavailable?: boolean | undefined;
}

type HostLocalField =
  | "binaryPath"
  | "resolvedPath"
  | "launchArgs"
  | "env"
  | "homePath"
  | "shadowHomePath";

export type CapabilitiesProviderView = Omit<ProviderSnapshot, HostLocalField> & {
  readonly delegatable: boolean;
  readonly modelCount?: number;
  readonly modelsTruncated?: true;
};

const normalizeDefault = (snap: ProviderSnapshot): ReadonlyArray<ProviderModel> => {
  if (!snap.models.some((m) => m.slug === snap.defaultModel)) return snap.models;
  return snap.models.map(({ isDefault: _d, ...m }) =>
    m.slug === snap.defaultModel ? { ...m, isDefault: true } : m,
  );
};

const defaultFirst = (models: ReadonlyArray<ProviderModel>) => [
  ...models.filter((m) => m.isDefault === true),
  ...models.filter((m) => m.isDefault !== true),
];

const matchesQuery = (model: ProviderModel, query: string) =>
  model.slug.toLowerCase().includes(query) || model.name.toLowerCase().includes(query);

const canTakeWork = (snap: ProviderSnapshot) => snap.status === "ready";

const toView = (
  snap: ProviderSnapshot,
  query: string | undefined,
  uncapped: boolean,
): CapabilitiesProviderView => {
  const {
    binaryPath: _b,
    resolvedPath: _r,
    launchArgs: _l,
    env: _e,
    homePath: _h,
    shadowHomePath: _s,
    ...rest
  } = snap;
  const models = normalizeDefault(snap);
  const matched = query ? models.filter((m) => matchesQuery(m, query)) : models;
  const ordered = defaultFirst(matched);
  const delegatable = canTakeWork(snap);
  const { defaultModel: _m, ...summary } = rest;
  const defaultSlug = models.find((m) => m.isDefault === true)?.slug;
  const base = {
    ...summary,
    delegatable,
    ...(defaultSlug === undefined ? {} : { defaultModel: defaultSlug }),
  };
  const cap = delegatable ? DEFAULT_MODEL_CAP : 1;
  if (uncapped || ordered.length <= cap) return { ...base, models: ordered };
  return {
    ...base,
    models: ordered.slice(0, cap),
    modelCount: ordered.length,
    modelsTruncated: true,
  };
};

export const buildCapabilitiesProviders = (
  snaps: ReadonlyArray<ProviderSnapshot>,
  args: CapabilitiesViewArgs,
): ReadonlyArray<CapabilitiesProviderView> => {
  const query = args.modelQuery?.trim().toLowerCase() || undefined;
  const uncapped = args.providerId !== undefined || query !== undefined;
  const enabled = snaps.filter((s) => s.enabled);
  const selected =
    args.providerId === undefined ? enabled : enabled.filter((s) => s.id === args.providerId);
  if (args.providerId !== undefined && selected.length === 0) {
    throw new Error(
      `Unknown or disabled providerId '${args.providerId}'. Enabled providers: ${enabled.map((s) => s.id).join(", ")}.`,
    );
  }
  const listAll = args.includeUnavailable === true || args.providerId !== undefined;
  return selected
    .filter((s) => listAll || canTakeWork(s))
    .map((s) => toView(s, query, uncapped))
    .filter((v) => query === undefined || v.models.length > 0);
};

export const listHiddenProviders = (
  snaps: ReadonlyArray<ProviderSnapshot>,
  args: CapabilitiesViewArgs,
) =>
  args.includeUnavailable === true || args.providerId !== undefined
    ? []
    : snaps.filter((s) => s.enabled && !canTakeWork(s)).map(({ id, status }) => ({ id, status }));
