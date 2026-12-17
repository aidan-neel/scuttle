import type { LinkedEnvironment, OsPlatform } from "@scuttle/contracts";
import { formatRelativeAge } from "@/lib/format.ts";

/** Adds the dash only after the fifth character so Backspace never sticks on it. */
export const formatPairingInput = (raw: string): string => {
  const compact = raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 8);

  return compact.length > 4 ? `${compact.slice(0, 4)}-${compact.slice(4)}` : compact;
};

const OS_LABELS: Record<OsPlatform, string> = {
  darwin: "macOS",
  linux: "Linux",
  win32: "Windows",
  other: "Other OS",
};

export const environmentPlatform = (environment: LinkedEnvironment): string =>
  `${OS_LABELS[environment.os]} · ${environment.arch}`;

export const relativeAgo = (iso: string | null, nowMs = Date.now()): string | null => {
  const age = iso === null ? "" : formatRelativeAge(iso, nowMs);
  if (age === "") return null;

  return age === "now" ? "just now" : `${age} ago`;
};

export const lastSeenLabel = (lastSeenAt: string | null, nowMs = Date.now()): string => {
  const ago = relativeAgo(lastSeenAt, nowMs);

  return ago === null ? "Not seen yet" : `Last seen ${ago}`;
};

const plural = (count: number, singular: string, pluralWord = `${singular}s`) =>
  `${count} ${count === 1 ? singular : pluralWord}`;

export const hostCountsLabel = (counts: {
  readonly agents: number;
  readonly threads: number;
}): string => `${plural(counts.agents, "agent")} · ${plural(counts.threads, "thread")}`;

export const unpairDescription = (
  name: string,
  counts: { readonly agents: number; readonly threads: number },
): string =>
  `${name} hosts ${plural(counts.agents, "agent")} and ${plural(counts.threads, "thread")}. Unpairing revokes its token; your synced agents and threads stay in your account and can be moved to another machine. Run scuttle pair on it again to reconnect.`;
