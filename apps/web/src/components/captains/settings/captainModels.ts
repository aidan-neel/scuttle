import type { ModelSelection } from "@scuttle/contracts";
import { formatModelSlug } from "@/lib/modelName.ts";

/** A model the person can pick, with the name their provider gives it. */
export interface CaptainModelOption {
  readonly selection: ModelSelection;
  readonly label: string;
}

export const modelKey = ({ providerId, providerKind, model }: ModelSelection): string =>
  JSON.stringify([providerId, providerKind, model]);

/** The pickable models plus any the Captain already uses that are no longer offered. */
export const withSavedModels = (
  models: ReadonlyArray<CaptainModelOption>,
  saved: ReadonlyArray<ModelSelection>,
): ReadonlyArray<CaptainModelOption> => {
  const byKey = new Map(models.map((option) => [modelKey(option.selection), option]));
  for (const selection of saved) {
    const key = modelKey(selection);
    if (!byKey.has(key)) byKey.set(key, { selection, label: formatModelSlug(selection.model) });
  }
  return [...byKey.values()];
};
