import type {
  AppUpdateComponentStatus,
  EnvironmentUpdateItem,
  EnvironmentUpdateItemState,
  EnvironmentUpdateReport,
  EnvironmentUpdateRun,
  ProviderUpdateStatus,
  UpdateOverview,
} from "@scuttle/contracts";
import { MAX_UPDATE_REPORT_ITEMS } from "@scuttle/contracts";
import { omitUndefined } from "@scuttle/shared/object";

export const SCUTTLE_ITEM_ID = "scuttle";

const clip = (value: string, max: number) => value.slice(0, max);

const clipOptional = (value: string | undefined, max: number) =>
  value ? clip(value, max) : undefined;

export const providerItemId = (status: ProviderUpdateStatus): string =>
  clip(
    status.providerKind === "acp-registry" && status.acpAgentId
      ? `provider:${status.providerKind}:${status.acpAgentId}`
      : `provider:${status.providerKind}`,
    64,
  );

export const scuttleComponent = (overview: UpdateOverview, isDesktop: boolean) =>
  isDesktop ? overview.desktop : overview.web;

const scuttleState = (
  component: AppUpdateComponentStatus,
  isDesktop: boolean,
): EnvironmentUpdateItemState | null => {
  switch (component.status) {
    case "available":
      return isDesktop || component.canSelfUpdate ? "available" : "manual";
    case "downloading":
    case "applying":
      return "updating";
    case "error":
      return "failed";
    default:
      return null;
  }
};

const providerState = (status: ProviderUpdateStatus): EnvironmentUpdateItemState | null => {
  if (status.status === "updating") return "updating";
  if (status.status !== "available") return null;

  return status.canSelfUpdate ? "available" : "manual";
};

export const scuttleItem = (
  component: AppUpdateComponentStatus,
  isDesktop: boolean,
): EnvironmentUpdateItem | null => {
  const state = scuttleState(component, isDesktop);
  if (state === null) return null;

  return {
    id: SCUTTLE_ITEM_ID,
    kind: "scuttle",
    name: isDesktop ? "Scuttle desktop app" : "Scuttle",
    ...omitUndefined({
      currentVersion: clipOptional(component.currentVersion, 40),
      latestVersion: clipOptional(component.latestVersion, 40),
      message: clipOptional(component.message, 300),
    }),
    state,
  };
};

export const providerItem = (status: ProviderUpdateStatus): EnvironmentUpdateItem | null => {
  const state = providerState(status);
  if (state === null) return null;

  return {
    id: providerItemId(status),
    kind: "provider",
    name: clip(status.providerName, 100) || status.providerKind,
    providerKind: clip(status.providerKind, 32),
    ...omitUndefined({
      acpAgentId: clipOptional(status.acpAgentId, 100),
      currentVersion: clipOptional(status.currentVersion, 40),
      latestVersion: clipOptional(status.latestVersion, 40),
      message: clipOptional(status.message, 300),
    }),
    state,
  };
};

export const isStale = (outcome: EnvironmentUpdateItem, fresh: EnvironmentUpdateItem) =>
  outcome.latestVersion !== fresh.latestVersion;

export const pendingItems = (
  overview: UpdateOverview,
  isDesktop: boolean,
): ReadonlyMap<string, EnvironmentUpdateItem> => {
  const items = new Map<string, EnvironmentUpdateItem>();
  const scuttle = scuttleItem(scuttleComponent(overview, isDesktop), isDesktop);
  if (scuttle !== null) items.set(scuttle.id, scuttle);

  for (const status of overview.providers) {
    const item = providerItem(status);
    if (item !== null && !items.has(item.id)) items.set(item.id, item);
  }

  return items;
};

/**
 * Merges the latest run's outcomes over the fresh check. An outcome is dropped once the check shows a
 * newer latest version, and a failure is dropped once the check no longer shows the item.
 */
export const buildUpdateReport = (input: {
  readonly pending: ReadonlyMap<string, EnvironmentUpdateItem>;
  readonly outcomes: ReadonlyMap<string, EnvironmentUpdateItem>;
  readonly run: EnvironmentUpdateRun | undefined;
  readonly checkedAt: string;
}): EnvironmentUpdateReport => {
  const items = new Map(input.pending);
  for (const [id, outcome] of input.outcomes) {
    const fresh = input.pending.get(id);
    if (fresh === undefined ? outcome.state === "failed" : isStale(outcome, fresh)) continue;
    items.set(id, outcome);
  }

  return {
    checkedAt: input.checkedAt,
    items: [...items.values()].slice(0, MAX_UPDATE_REPORT_ITEMS),
    ...(input.run === undefined ? {} : { run: input.run }),
  };
};
