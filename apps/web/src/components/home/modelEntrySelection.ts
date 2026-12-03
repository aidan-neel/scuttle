import type { EffortLevel, ModelSelection } from "@scuttle/contracts";
import type { ModelEntry } from "@/lib/modelGrouping.ts";

export const effortFor = (entry: ModelEntry, current: EffortLevel | undefined) =>
  current && entry.model.efforts.includes(current)
    ? current
    : (entry.model.defaultEffort ?? entry.model.efforts[0]);

export const selectionForEntry = (
  entry: ModelEntry,
  effort: EffortLevel | undefined,
): ModelSelection => ({
  providerId: entry.provider.id,
  providerKind: entry.provider.kind,
  model: entry.model.slug,
  ...(effort ? { effort } : {}),
});
