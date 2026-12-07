import type { ProviderModel } from "@scuttle/contracts";
import { modelFavoriteKey } from "@/lib/modelFavorites.ts";
import { displayModelName, upstreamOf as parseUpstream } from "@/lib/modelGrouping.ts";

export const ALL_UPSTREAMS = "all";
const UNPREFIXED_UPSTREAM = "";

export interface UpstreamGroup {
  readonly id: string;
  readonly label: string;
  readonly count: number;
}

export interface IndexedCatalogModel {
  readonly model: ProviderModel;
  readonly key: string;
  readonly displayName: string;
  readonly upstreamId: string;
  readonly upstreamLabel: string;
  readonly searchText: string;
}

export interface ModelCatalogIndex {
  readonly entries: ReadonlyArray<IndexedCatalogModel>;
  readonly groups: ReadonlyArray<UpstreamGroup>;
}

export const upstreamOf = (slug: string): string =>
  parseUpstream(slug)?.label ?? UNPREFIXED_UPSTREAM;

export const upstreamLabel = (id: string): string => (id === UNPREFIXED_UPSTREAM ? "Other" : id);

export const modelDisplayName = (model: ProviderModel): string =>
  displayModelName(model, parseUpstream(model.slug));

const indexCache = new WeakMap<ReadonlyArray<ProviderModel>, Map<string, ModelCatalogIndex>>();

export const indexModelCatalog = (
  providerId: string,
  models: ReadonlyArray<ProviderModel>,
): ModelCatalogIndex => {
  let byProvider = indexCache.get(models);
  const cached = byProvider?.get(providerId);
  if (cached !== undefined) return cached;

  const counts = new Map<string, number>();
  const entries: IndexedCatalogModel[] = [];
  for (const model of models) {
    const parsed = parseUpstream(model.slug);
    const upstreamId = parsed?.label ?? UNPREFIXED_UPSTREAM;
    const label = upstreamLabel(upstreamId);
    const displayName = displayModelName(model, parsed);
    counts.set(upstreamId, (counts.get(upstreamId) ?? 0) + 1);
    entries.push({
      model,
      key: modelFavoriteKey(providerId, model.slug),
      displayName,
      upstreamId,
      upstreamLabel: label,
      searchText: `${displayName}\0${model.name}\0${model.slug}\0${label}`.toLowerCase(),
    });
  }

  const groups: ReadonlyArray<UpstreamGroup> =
    counts.size < 2
      ? []
      : [...counts]
          .map(([id, count]) => ({ id, label: upstreamLabel(id), count }))
          .sort((a, b) => {
            if (a.id === UNPREFIXED_UPSTREAM) return 1;
            if (b.id === UNPREFIXED_UPSTREAM) return -1;
            return b.count - a.count || a.label.localeCompare(b.label);
          });

  const built: ModelCatalogIndex = { entries, groups };
  if (byProvider === undefined) {
    byProvider = new Map();
    indexCache.set(models, byProvider);
  }
  byProvider.set(providerId, built);
  return built;
};

export const upstreamGroups = (
  models: ReadonlyArray<ProviderModel>,
): ReadonlyArray<UpstreamGroup> => indexModelCatalog("", models).groups;

interface ModelFilter {
  readonly query: string;
  readonly upstream: string;
}

export const filterIndexedModels = (
  entries: ReadonlyArray<IndexedCatalogModel>,
  { query, upstream }: ModelFilter,
): ReadonlyArray<IndexedCatalogModel> => {
  const q = query.trim().toLowerCase();
  if (upstream === ALL_UPSTREAMS && q.length === 0) return entries;
  return entries.filter(
    (entry) =>
      (upstream === ALL_UPSTREAMS || entry.upstreamId === upstream) &&
      (q.length === 0 || entry.searchText.includes(q)),
  );
};

export const filterModels = (
  models: ReadonlyArray<ProviderModel>,
  filter: ModelFilter,
): ReadonlyArray<ProviderModel> =>
  filterIndexedModels(indexModelCatalog("", models).entries, filter).map((entry) => entry.model);
