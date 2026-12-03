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

const MAX_SIDEBAR_ROWS = 200;

export interface SidebarSkeletonHints {
  readonly pinnedAgents: number;
  readonly unpinnedAgents: number;
  readonly openThreads: number;
  readonly hasSettled: boolean;
}

export const DEFAULT_SIDEBAR_SKELETON_HINTS: SidebarSkeletonHints = {
  pinnedAgents: 0,
  unpinnedAgents: 0,
  openThreads: 0,
  hasSettled: false,
};

const clampCount = (value: unknown, max: number, fallback: number): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(max, Math.round(value)));
};

export const repeatSamples = <T>(samples: ReadonlyArray<T>, count: number): Array<T> => {
  const rows: Array<T> = [];
  while (samples.length > 0 && rows.length < count) {
    rows.push(...samples.slice(0, count - rows.length));
  }
  return rows;
};

export const normalizeSidebarSkeletonHints = (raw: unknown): SidebarSkeletonHints => {
  if (typeof raw !== "object" || raw === null) return DEFAULT_SIDEBAR_SKELETON_HINTS;
  return {
    pinnedAgents: clampCount(
      "pinnedAgents" in raw ? raw.pinnedAgents : undefined,
      MAX_SIDEBAR_ROWS,
      DEFAULT_SIDEBAR_SKELETON_HINTS.pinnedAgents,
    ),
    unpinnedAgents: clampCount(
      "unpinnedAgents" in raw ? raw.unpinnedAgents : undefined,
      MAX_SIDEBAR_ROWS,
      DEFAULT_SIDEBAR_SKELETON_HINTS.unpinnedAgents,
    ),
    openThreads: clampCount(
      "openThreads" in raw ? raw.openThreads : undefined,
      MAX_SIDEBAR_ROWS,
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
