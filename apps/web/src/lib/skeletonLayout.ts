import { forgetShapes, type RevealSpec } from "skullet";

export const SKULLET_FAST_LOAD_MS = 150;

export const SKULLET_REVEAL: RevealSpec = {
  hold: SKULLET_FAST_LOAD_MS,
  choose: (ctx) =>
    ctx.input || ctx.waited < SKULLET_FAST_LOAD_MS
      ? { duration: 0 }
      : { order: "together", duration: 150 },
};

const SKULLET_CACHE_VERSION_KEY = "scuttle.skullet-cache.v1";
const SKULLET_CACHE_VERSION = "2";
const SIDEBAR_HINTS_KEY = "scuttle.sidebar-layout.v1";

const MAX_PINNED_AGENTS = 8;
const MAX_UNPINNED_AGENTS = 8;
const MAX_OPEN_THREADS = 10;

export interface SidebarSkeletonHints {
  readonly pinnedAgents: number;
  readonly unpinnedAgents: number;
  readonly openThreads: number;
  readonly hasSettled: boolean;
}

export const DEFAULT_SIDEBAR_SKELETON_HINTS: SidebarSkeletonHints = {
  pinnedAgents: 0,
  unpinnedAgents: 2,
  openThreads: 4,
  hasSettled: false,
};

const clampCount = (value: unknown, max: number, fallback: number): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(max, Math.round(value)));
};

export const normalizeSidebarSkeletonHints = (raw: unknown): SidebarSkeletonHints => {
  if (typeof raw !== "object" || raw === null) return DEFAULT_SIDEBAR_SKELETON_HINTS;
  return {
    pinnedAgents: clampCount(
      "pinnedAgents" in raw ? raw.pinnedAgents : undefined,
      MAX_PINNED_AGENTS,
      DEFAULT_SIDEBAR_SKELETON_HINTS.pinnedAgents,
    ),
    unpinnedAgents: clampCount(
      "unpinnedAgents" in raw ? raw.unpinnedAgents : undefined,
      MAX_UNPINNED_AGENTS,
      DEFAULT_SIDEBAR_SKELETON_HINTS.unpinnedAgents,
    ),
    openThreads: clampCount(
      "openThreads" in raw ? raw.openThreads : undefined,
      MAX_OPEN_THREADS,
      DEFAULT_SIDEBAR_SKELETON_HINTS.openThreads,
    ),
    hasSettled:
      "hasSettled" in raw && typeof raw.hasSettled === "boolean"
        ? raw.hasSettled
        : DEFAULT_SIDEBAR_SKELETON_HINTS.hasSettled,
  };
};

export const readSidebarSkeletonHints = (): SidebarSkeletonHints => {
  if (typeof window === "undefined") return DEFAULT_SIDEBAR_SKELETON_HINTS;
  try {
    const raw = window.localStorage.getItem(SIDEBAR_HINTS_KEY);
    if (raw === null) return DEFAULT_SIDEBAR_SKELETON_HINTS;
    return normalizeSidebarSkeletonHints(JSON.parse(raw));
  } catch {
    return DEFAULT_SIDEBAR_SKELETON_HINTS;
  }
};

export const writeSidebarSkeletonHints = (hints: SidebarSkeletonHints): void => {
  if (typeof window === "undefined") return;
  const normalized = normalizeSidebarSkeletonHints(hints);
  try {
    window.localStorage.setItem(SIDEBAR_HINTS_KEY, JSON.stringify(normalized));
  } catch {
    return;
  }
};

export const patchSidebarSkeletonHints = (patch: Partial<SidebarSkeletonHints>): void => {
  const current = readSidebarSkeletonHints();
  const next = normalizeSidebarSkeletonHints({ ...current, ...patch });
  if (
    next.pinnedAgents === current.pinnedAgents &&
    next.unpinnedAgents === current.unpinnedAgents &&
    next.openThreads === current.openThreads &&
    next.hasSettled === current.hasSettled
  ) {
    return;
  }
  writeSidebarSkeletonHints(next);
};

export const clearStaleSkulletShapes = (): void => {
  if (typeof window === "undefined") return;
  try {
    if (window.localStorage.getItem(SKULLET_CACHE_VERSION_KEY) === SKULLET_CACHE_VERSION) {
      return;
    }
    forgetShapes({ persisted: true });
    window.localStorage.setItem(SKULLET_CACHE_VERSION_KEY, SKULLET_CACHE_VERSION);
  } catch {
    return;
  }
};
