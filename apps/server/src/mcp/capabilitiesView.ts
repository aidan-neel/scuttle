import type { ProviderKind, ProviderModel, ProviderSnapshot } from "@scuttle/contracts";
import {
  checkAntigravityOrchestrationPolicy,
  isAntigravityInstance,
} from "../providers/antigravityPolicy.ts";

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
  readonly delegationBlockedReason?: string;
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

type Caller = ProviderKind | undefined;

const blockedReason = (snap: ProviderSnapshot, callerProviderKind: Caller) =>
  checkAntigravityOrchestrationPolicy({
    callerProviderKind,
    targetProviderKind: isAntigravityInstance(snap) ? "antigravity" : snap.kind,
    actionLabel: "delegation",
  });

const canTakeWork = (snap: ProviderSnapshot, callerProviderKind: Caller) =>
  snap.status === "ready" && blockedReason(snap, callerProviderKind) === null;

const toView = (
  snap: ProviderSnapshot,
  query: string | undefined,
  uncapped: boolean,
  callerProviderKind: Caller,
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
  const delegatable = canTakeWork(snap, callerProviderKind);
  const delegationBlockedReason = blockedReason(snap, callerProviderKind);
  const { defaultModel: _m, ...summary } = rest;
  const defaultSlug = models.find((m) => m.isDefault === true)?.slug;
  const base = {
    ...summary,
    delegatable,
    ...(delegationBlockedReason === null ? {} : { delegationBlockedReason }),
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
  callerProviderKind?: ProviderKind,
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
    .filter((s) => listAll || canTakeWork(s, callerProviderKind))
    .map((s) => toView(s, query, uncapped, callerProviderKind))
    .filter((v) => query === undefined || v.models.length > 0);
};

export const listHiddenProviders = (
  snaps: ReadonlyArray<ProviderSnapshot>,
  args: CapabilitiesViewArgs,
  callerProviderKind?: ProviderKind,
) =>
  args.includeUnavailable === true || args.providerId !== undefined
    ? []
    : snaps
        .filter((s) => s.enabled && !canTakeWork(s, callerProviderKind))
        .map((s) => {
          const reason = blockedReason(s, callerProviderKind);
          return {
            id: s.id,
            status: s.status,
            ...(reason === null ? {} : { delegationBlockedReason: reason }),
          };
        });
