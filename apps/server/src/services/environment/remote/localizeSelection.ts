import type { ModelSelection, ProviderSnapshot } from "@scuttle/contracts";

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
