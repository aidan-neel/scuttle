import { omitUndefined } from "@scuttle/shared/object";
import type {
  AcpRegistryAgentSummary,
  ApplyUpdateResult,
  ProviderSnapshot,
  ProviderUpdateStatus,
} from "@scuttle/contracts";
import { type BuiltInProviderUpdatePlan, compareSemver } from "./updateHelpers.ts";

export const updatingProviderStatus = (
  snap: ProviderSnapshot,
  checkedAt: string,
): ProviderUpdateStatus => ({
  providerId: snap.id,
  providerKind: snap.kind,
  providerName: snap.name,
  ...(snap.acpAgentId ? { acpAgentId: snap.acpAgentId } : {}),
  ...((snap.version ?? snap.acpVersion) ? { currentVersion: snap.acpVersion ?? snap.version } : {}),
  status: "updating",
  canSelfUpdate: false,
  updateMethod: snap.kind === "acp-registry" ? "acp-registry" : "cli-self-update",
  message: "Updating…",
  checkedAt,
});

export const acpProviderStatus = (
  snap: ProviderSnapshot,
  entry: AcpRegistryAgentSummary | undefined,
  checkedAt: string,
): ProviderUpdateStatus => {
  const currentVersion = snap.acpVersion ?? snap.version;
  const base = {
    providerId: snap.id,
    providerKind: snap.kind,
    providerName: snap.name,
    ...omitUndefined({
      acpAgentId: snap.acpAgentId || undefined,
      currentVersion: currentVersion || undefined,
    }),
    updateMethod: "acp-registry" as const,
    checkedAt,
  };
  if (!entry) {
    return {
      ...base,
      status: "unknown",
      canSelfUpdate: false,
      message: "Unable to match this agent in the ACP Registry.",
    };
  }
  const cmp = compareSemver(currentVersion, entry.version);
  const hasUpdate =
    cmp !== null ? cmp < 0 : currentVersion !== undefined && currentVersion !== entry.version;
  const releaseUrl = entry.website ?? entry.repository;
  return {
    ...base,
    latestVersion: entry.version,
    status: hasUpdate ? "available" : "up-to-date",
    canSelfUpdate: true,
    ...(releaseUrl ? { releaseUrl } : {}),
    message: hasUpdate
      ? `Registry v${entry.version} is available.`
      : `Up to date (v${entry.version}).`,
  };
};

export const staticBuiltInProviderStatus = (
  snap: ProviderSnapshot,
  plan: BuiltInProviderUpdatePlan,
  checkedAt: string,
): ProviderUpdateStatus | null => {
  if (snap.status === "unavailable" && !snap.resolvedPath) {
    return {
      providerId: snap.id,
      providerKind: snap.kind,
      providerName: snap.name,
      status: "not-installed",
      canSelfUpdate: false,
      updateMethod: plan.method,
      updateCommand: plan.displayCommand,
      ...(plan.releaseUrl ? { releaseUrl: plan.releaseUrl } : {}),
      message: snap.setupHint ?? "CLI is not installed.",
      checkedAt,
    };
  }
  if (plan.method === "manual") {
    return {
      providerId: snap.id,
      providerKind: snap.kind,
      providerName: snap.name,
      ...(snap.version ? { currentVersion: snap.version } : {}),
      status: "manual",
      canSelfUpdate: false,
      updateMethod: "manual",
      updateCommand: plan.displayCommand,
      ...(plan.releaseUrl ? { releaseUrl: plan.releaseUrl } : {}),
      message: "Managed externally.",
      checkedAt,
    };
  }
  return null;
};

export const versionedBuiltInProviderStatus = (
  snap: ProviderSnapshot,
  plan: BuiltInProviderUpdatePlan,
  latestVersion: string | undefined,
  checkedAt: string,
): ProviderUpdateStatus => {
  const cmp = compareSemver(snap.version, latestVersion);
  const status =
    latestVersion === undefined ? "unknown" : cmp !== null && cmp < 0 ? "available" : "up-to-date";
  return {
    providerId: snap.id,
    providerKind: snap.kind,
    providerName: snap.name,
    ...omitUndefined({
      currentVersion: snap.version || undefined,
      latestVersion: latestVersion || undefined,
    }),
    status,
    canSelfUpdate: plan.canSelfUpdate,
    updateMethod: plan.method,
    updateCommand: plan.displayCommand,
    message:
      status === "available"
        ? `v${latestVersion} is available.`
        : status === "up-to-date"
          ? "Up to date."
          : "Could not determine latest version.",
    checkedAt,
  };
};

export const providerUpdateResult = (input: {
  readonly provider: ProviderSnapshot;
  readonly providerStatus: ProviderUpdateStatus;
  readonly previousVersion: string | undefined;
  readonly newVersion: string | undefined;
  readonly unchangedMessage: string;
}): ApplyUpdateResult => ({
  ok: true,
  target: "provider",
  ...omitUndefined({
    previousVersion: input.previousVersion || undefined,
    newVersion: input.newVersion || undefined,
  }),
  reloadRequired: false,
  message:
    input.newVersion && input.newVersion !== input.previousVersion
      ? `Updated ${input.provider.name} to v${input.newVersion}.`
      : input.unchangedMessage,
  provider: input.provider,
  providerStatus: input.providerStatus,
});
