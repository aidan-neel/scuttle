import type { GitStatus, PreviewTab } from "@scuttle/contracts";
import {
  type ActivityLog,
  type BrowserEvent,
  EMPTY_ACTIVITY,
  recordActivity,
  tabEvents,
} from "./browserActivity.ts";
import { removePreviewTab, upsertPreviewTab } from "./previewModel.ts";

export type LaunchableSurface = "browser" | "changes" | "requests" | "console" | "simulator";
export type SidebarSurface = LaunchableSurface | "new-tab";

export interface SidebarState {
  readonly threadId: string;
  readonly tabs: ReadonlyArray<PreviewTab>;
  readonly selectedId: string | null;
  readonly open: boolean;
  readonly surface: SidebarSurface;
  readonly activity: ActivityLog;
  readonly takenOver: boolean;
}

export const initialSidebarState = (threadId: string): SidebarState => ({
  threadId,
  tabs: [],
  selectedId: null,
  open: false,
  surface: "browser",
  activity: EMPTY_ACTIVITY,
  takenOver: false,
});

export const mergeLoadedTabs = (
  state: SidebarState,
  loaded: ReadonlyArray<PreviewTab>,
): SidebarState => {
  const fresh = loaded.filter((tab) => !state.tabs.some((known) => known.id === tab.id));
  const activity = fresh.reduce(
    (log, tab) => recordActivity(log, tabEvents(undefined, tab), tab.updatedAt),
    state.activity,
  );
  return { ...state, tabs: loaded.reduce(upsertPreviewTab, state.tabs), activity };
};

const showsPage = (surface: SidebarSurface) => surface === "browser" || surface === "console";

export const applyPreviewUpdated = (
  state: SidebarState,
  tab: PreviewTab,
  mayOpen = true,
): SidebarState => {
  const previous = state.tabs.find((existing) => existing.id === tab.id);
  const navigated = previous === undefined || previous.url !== tab.url;
  return {
    ...state,
    tabs: upsertPreviewTab(state.tabs, tab),
    selectedId: previous === undefined ? tab.id : state.selectedId,
    open: state.open || (navigated && mayOpen),
    surface: navigated && !showsPage(state.surface) ? "browser" : state.surface,
    activity: recordActivity(state.activity, tabEvents(previous, tab), tab.updatedAt),
  };
};

export const recordUserAction = (
  state: SidebarState,
  event: BrowserEvent,
  at: string,
): SidebarState => ({
  ...state,
  takenOver: true,
  activity: recordActivity(
    state.activity,
    state.takenOver ? [event] : [{ kind: "take-over" }, event],
    at,
  ),
});

export const setTakenOver = (state: SidebarState, takenOver: boolean, at: string): SidebarState =>
  state.takenOver === takenOver
    ? state
    : {
        ...state,
        takenOver,
        activity: recordActivity(
          state.activity,
          [{ kind: takenOver ? "take-over" : "hand-back" }],
          at,
        ),
      };

export const applyPreviewClosed = (state: SidebarState, tabId: string): SidebarState => {
  const tabs = removePreviewTab(state.tabs, tabId);
  if (tabs === state.tabs) return state;
  return { ...state, tabs, selectedId: state.selectedId === tabId ? null : state.selectedId };
};

export const showSurface = (state: SidebarState, surface: SidebarSurface): SidebarState => ({
  ...state,
  open: true,
  surface,
});

export const selectPreviewTab = (state: SidebarState, tabId: string): SidebarState => ({
  ...state,
  selectedId: tabId,
  surface: "browser",
});

export const activePreviewTab = (state: SidebarState): PreviewTab | null =>
  state.tabs.find((tab) => tab.id === state.selectedId) ?? state.tabs.at(-1) ?? null;

export type GitAvailability = "unknown" | "repo" | "not-a-repo";

export const gitAvailability = (status: GitStatus | null): GitAvailability =>
  status === null ? "unknown" : status.kind === "repo" ? "repo" : "not-a-repo";

export const isSurfaceDisabled = (surface: LaunchableSurface, git: GitAvailability): boolean =>
  (surface === "changes" || surface === "requests") && git === "not-a-repo";

export interface PaneWidthBounds {
  readonly min: number;
  readonly max: number;
  readonly initial: number;
  readonly step: number;
}

export const PREVIEW_SIDEBAR = {
  min: 400,
  max: 1040,
  initial: 640,
  step: 16,
} as const satisfies PaneWidthBounds;

export const clampSidebarWidth = (
  width: number,
  bounds: PaneWidthBounds = PREVIEW_SIDEBAR,
): number => Math.round(Math.min(bounds.max, Math.max(bounds.min, width)));

export const parseStoredSidebarWidth = (
  raw: string | null,
  bounds: PaneWidthBounds = PREVIEW_SIDEBAR,
): number => {
  const value = raw === null ? Number.NaN : Number(raw);
  return Number.isFinite(value) && value > 0 ? clampSidebarWidth(value, bounds) : bounds.initial;
};

export const dragSidebarWidth = (
  startWidth: number,
  startX: number,
  x: number,
  bounds: PaneWidthBounds = PREVIEW_SIDEBAR,
): number => clampSidebarWidth(startWidth + startX - x, bounds);

export const keyResizeSidebarWidth = (
  width: number,
  key: string,
  bounds: PaneWidthBounds = PREVIEW_SIDEBAR,
): number | null => {
  if (key === "ArrowLeft") return clampSidebarWidth(width + bounds.step, bounds);
  if (key === "ArrowRight") return clampSidebarWidth(width - bounds.step, bounds);
  if (key === "Home") return bounds.min;
  if (key === "End") return bounds.max;
  return null;
};

export interface SidebarKeyEvent {
  readonly key: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly repeat: boolean;
  readonly isComposing: boolean;
  readonly defaultPrevented: boolean;
}

type SidebarKeyAction =
  | { readonly kind: "show"; readonly surface: LaunchableSurface }
  | { readonly kind: "close" };

export const SURFACE_KEYS: Record<LaunchableSurface, string> = {
  browser: "B",
  changes: "D",
  requests: "P",
  console: "C",
  simulator: "S",
};

const LAUNCHABLE: ReadonlyArray<LaunchableSurface> = [
  "browser",
  "changes",
  "requests",
  "console",
  "simulator",
];

const SURFACE_BY_KEY = new Map(
  LAUNCHABLE.map((surface) => [SURFACE_KEYS[surface].toLowerCase(), surface] as const),
);

export const resolveSidebarKey = (
  event: SidebarKeyEvent,
  focusBlocked: boolean,
  paneOpen: boolean,
): SidebarKeyAction | null => {
  if (focusBlocked || event.defaultPrevented || event.isComposing || event.repeat) return null;
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return null;
  if (event.key === "Escape") return paneOpen ? { kind: "close" } : null;
  const surface = SURFACE_BY_KEY.get(event.key.toLowerCase());
  return surface === undefined ? null : { kind: "show", surface };
};

export const QUICK_OPEN_PORTS: ReadonlyArray<number> = [5173, 3000, 8080];
