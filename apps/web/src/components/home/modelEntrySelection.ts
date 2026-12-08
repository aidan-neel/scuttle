import type {
  EffortLevel,
  ModelSelection,
  ProviderModel,
  ProviderSnapshot,
} from "@scuttle/contracts";
import type { ModelEntry } from "@/lib/modelGrouping.ts";

/** The effort a model runs at: the current effort when the model offers it, else its default. */
export const resolveEffort = (
  model: ProviderModel,
  current: EffortLevel | undefined,
): EffortLevel | undefined =>
  current && model.efforts.includes(current) ? current : (model.defaultEffort ?? model.efforts[0]);

export const effortFor = (entry: ModelEntry, current: EffortLevel | undefined) =>
  resolveEffort(entry.model, current);

export const selectionForEntry = (
  entry: ModelEntry,
  effort: EffortLevel | undefined,
): ModelSelection => ({
  providerId: entry.provider.id,
  providerKind: entry.provider.kind,
  model: entry.model.slug,
  ...(effort ? { effort } : {}),
});

/** Tooltip naming the account, only where the logo alone cannot tell providers apart. */
export const providerTitle = (
  modelName: string,
  provider: ProviderSnapshot,
  providers: ReadonlyArray<ProviderSnapshot>,
): string | undefined => {
  const ambiguous =
    provider.kind === "acp-registry" ||
    providers.some((other) => other.kind === provider.kind && other.id !== provider.id);

  return ambiguous ? `${modelName} · ${provider.name}` : undefined;
};
