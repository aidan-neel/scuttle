import {
  type Automation,
  type HandoffImportInput,
  ModelSelection,
  type ProviderSnapshot,
} from "@scuttle/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { pickDefaultModelSelection } from "../../agent/agentPrompts.ts";

export const localizeSelection = (
  selection: ModelSelection,
  snapshots: ReadonlyArray<ProviderSnapshot>,
) => {
  const enabled = snapshots.filter((provider) => provider.enabled);
  const ready = enabled.filter(
    (provider) => provider.status === "ready" && provider.kind === selection.providerKind,
  );
  const offersModel = (provider: ProviderSnapshot) =>
    provider.models.some((model) => model.slug === selection.model);

  const exact = ready.find(
    (provider) =>
      provider.id === selection.providerId &&
      (provider.kind === "claude" || !provider.models.length || offersModel(provider)),
  );
  if (exact) return { kind: "exact", selection } as const;

  const match = ready.find(offersModel);
  if (match) {
    return {
      kind: "localized",
      selection: { ...selection, providerId: match.id },
      warning: `Using ${match.id} on this machine for ${selection.model} because ${selection.providerId} is unavailable.`,
    } as const;
  }

  const available = enabled.map(
    (provider) => `${provider.name} (${provider.id}, ${provider.status})`,
  );
  return {
    kind: "unavailable",
    message: `No ready ${selection.providerKind} provider offers ${selection.model} on this machine. Enabled providers: ${available.join(", ") || "none"}.`,
  } as const;
};

const decodeSelection = Schema.decodeUnknownOption(ModelSelection);

/** The model a lead continues with here, and what to tell the user when it changed. */
export const selectionFor = (
  saved: HandoffImportInput["record"]["thread"]["modelSelection"],
  snapshots: ReadonlyArray<ProviderSnapshot>,
) => {
  const wanted = Option.getOrElse(decodeSelection(saved), () =>
    pickDefaultModelSelection(snapshots),
  );
  const localized = localizeSelection(wanted, snapshots);
  if (localized.kind === "exact") return { selection: localized.selection, warnings: [] };
  if (localized.kind === "localized")
    return { selection: localized.selection, warnings: [localized.warning] };

  const enabled = snapshots.filter((p) => p.enabled);
  const preferred = enabled.filter(
    (p) => p.kind === wanted.providerKind && p.status === "ready" && p.models.length,
  );
  const selection = pickDefaultModelSelection(preferred.length ? preferred : enabled, {
    excludeAntigravity: wanted.providerKind !== "antigravity",
  });

  return {
    selection,
    warnings: [`${localized.message} Using ${selection.providerId} / ${selection.model}.`],
  };
};

/** Keeps a model whose provider is set up here, even while that provider isn't ready yet. */
export const localizeKnown = (
  selection: ModelSelection,
  snapshots: ReadonlyArray<ProviderSnapshot>,
): ModelSelection =>
  snapshots.some(({ id, enabled }) => enabled && id === selection.providerId)
    ? selection
    : selectionFor(selection, snapshots).selection;

export const localizeAutomation = (
  automation: Automation,
  snapshots: ReadonlyArray<ProviderSnapshot>,
): Automation => ({
  ...automation,
  workerModel: localizeKnown(automation.workerModel, snapshots),
});
