import type { SettingsSnapshot, SyncedSettings } from "@scuttle/contracts";

export type SyncDecision =
  | { readonly kind: "pull"; readonly snapshot: SettingsSnapshot }
  | { readonly kind: "push"; readonly baseVersion: number }
  | { readonly kind: "unchanged"; readonly snapshot: SettingsSnapshot };

const sameValue = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => sameValue(item, b[index]))
    );
  }
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;

  const left = Object.entries(a);
  const right = new Map(Object.entries(b));

  return (
    left.length === right.size &&
    left.every(([key, value]) => right.has(key) && sameValue(value, right.get(key)))
  );
};

export const sameSettings = (a: SyncedSettings, b: SyncedSettings): boolean => sameValue(a, b);

/** The cloud wins when it holds a newer saved version than this device last saw. */
export const decideSync = (
  local: SyncedSettings,
  lastKnownVersion: number | null,
  remote: SettingsSnapshot,
): SyncDecision => {
  if (remote.version > (lastKnownVersion ?? 0) && remote.updatedAt !== null) {
    return { kind: "pull", snapshot: remote };
  }
  if (sameSettings(local, remote.settings)) return { kind: "unchanged", snapshot: remote };

  return { kind: "push", baseVersion: remote.version };
};
