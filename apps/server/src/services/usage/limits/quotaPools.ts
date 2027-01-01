import {
  mostConstrainedWindow,
  type ProviderSnapshot,
  type ProviderUsageLimitSnapshot,
} from "@scuttle/contracts";

type PoolIdentity = Pick<ProviderSnapshot, "id" | "kind" | "homePath" | "shadowHomePath" | "env">;

const CREDENTIAL_ENV = /key|token|auth|credential|home|config_dir|base_url|_db$/i;

const credentialFingerprint = (env: PoolIdentity["env"]): string =>
  Object.entries(env ?? {})
    .filter(([key]) => CREDENTIAL_ENV.test(key))
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");

/** Mirrors where each kind signs in; see `materializeProviderRuntime`. */
const loginHome = (provider: PoolIdentity): string => {
  const home = provider.homePath?.trim() ?? "";
  const shadow = provider.shadowHomePath?.trim() ?? "";
  switch (provider.kind) {
    case "claude":
      return home || shadow;
    case "codex":
      return shadow || (provider.id === "codex" ? home : `instance:${provider.id}`);
    case "antigravity":
      return shadow || home || `instance:${provider.id}`;
    default:
      return shadow || home;
  }
};

/** Two instances that sign in through the same home share one login, so they share its caps too. */
export const quotaPoolKey = (provider: PoolIdentity): string =>
  Bun.hash(
    JSON.stringify([provider.kind, loginHome(provider), credentialFingerprint(provider.env)]),
  ).toString(36);

const accountWindows = (providerId: string, limits: ReadonlyArray<ProviderUsageLimitSnapshot>) =>
  limits.find((entry) => entry.providerId === providerId)?.windows ?? [];

const quotaReading = (
  providerId: string,
  limits: ReadonlyArray<ProviderUsageLimitSnapshot>,
): string | undefined => {
  const used = accountWindows(providerId, limits).filter(
    (window) => window.usedPercent > 0 && window.resetsAt !== undefined,
  );
  if (used.length < 2) return undefined;
  return used
    .map((window) => `${window.id}:${window.usedPercent}:${window.resetsAt}`)
    .toSorted()
    .join("|");
};

/** One subscription can be signed in twice under separate homes; its readings then match exactly. */
export const sharesQuotaPool = (
  a: PoolIdentity,
  b: PoolIdentity,
  limits: ReadonlyArray<ProviderUsageLimitSnapshot>,
): boolean => {
  if (a.id === b.id || quotaPoolKey(a) === quotaPoolKey(b)) return true;
  if (a.kind !== b.kind) return false;
  const reading = quotaReading(a.id, limits);
  return reading !== undefined && reading === quotaReading(b.id, limits);
};

export const accountHeadroomPercent = (
  providerId: string,
  limits: ReadonlyArray<ProviderUsageLimitSnapshot>,
): number => {
  const accountWide = accountWindows(providerId, limits).filter(
    (window) => window.models === undefined,
  );
  return mostConstrainedWindow(accountWide)?.remainingPercent ?? 100;
};
