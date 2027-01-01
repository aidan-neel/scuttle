import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

const Resource = Schema.NullOr(Schema.String);

const CaptainTabSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("new-tab") }),
  Schema.Struct({ kind: Schema.Literal("needs-you"), requestId: Resource }),
  Schema.Struct({ kind: Schema.Literal("preview"), url: Resource }),
  Schema.Struct({ kind: Schema.Literal("design") }),
  Schema.Struct({ kind: Schema.Literal("terminal"), terminalId: Resource }),
  Schema.Struct({ kind: Schema.Literal("files"), path: Resource }),
  Schema.Struct({ kind: Schema.Literal("diff"), branch: Resource }),
  Schema.Struct({ kind: Schema.Literal("pr"), number: Schema.NullOr(Schema.Int) }),
  Schema.Struct({ kind: Schema.Literal("subagents"), runId: Resource }),
  Schema.Struct({ kind: Schema.Literal("goals"), goalId: Resource }),
  Schema.Struct({ kind: Schema.Literal("limits") }),
  Schema.Struct({ kind: Schema.Literal("pages"), pageId: Resource, title: Resource }),
  Schema.Struct({ kind: Schema.Literal("services"), serviceId: Resource }),
  Schema.Struct({ kind: Schema.Literal("side-chat"), chatId: Resource }),
]);

export type CaptainTab = typeof CaptainTabSchema.Type;
export type CaptainTabKind = CaptainTab["kind"];
export type CaptainTabOf<Kind extends CaptainTabKind> = Extract<CaptainTab, { kind: Kind }>;

const PaneSchema = Schema.Struct({
  tabs: Schema.Array(CaptainTabSchema),
  activeId: Schema.String,
});
const PaneIdSchema = Schema.Literals(["top", "bottom"]);
const TabsStateSchema = Schema.Struct({
  top: PaneSchema,
  bottom: Schema.NullOr(PaneSchema),
  expanded: Schema.NullOr(PaneIdSchema),
});

export type CaptainPane = typeof PaneSchema.Type;
export type CaptainPaneId = typeof PaneIdSchema.Type;
export type CaptainTabsState = typeof TabsStateSchema.Type;

export type CaptainTabsAction =
  | { readonly type: "open"; readonly tab: CaptainTab; readonly pane?: CaptainPaneId }
  | { readonly type: "open-below"; readonly tab: CaptainTab }
  | {
      readonly type: "replace";
      readonly pane: CaptainPaneId;
      readonly id: string;
      readonly tab: CaptainTab;
    }
  | { readonly type: "activate"; readonly pane: CaptainPaneId; readonly id: string }
  | { readonly type: "close"; readonly pane: CaptainPaneId; readonly id: string }
  | { readonly type: "toggle-expanded"; readonly pane: CaptainPaneId };

/** Detail tabs open once per item. Overview tabs open once and change what they show. */
export const tabId = (tab: CaptainTab): string => {
  switch (tab.kind) {
    case "terminal":
      return tab.terminalId === null ? tab.kind : `${tab.kind}:${tab.terminalId}`;
    case "diff":
      return tab.branch === null ? tab.kind : `${tab.kind}:${tab.branch}`;
    case "pr":
      return tab.number === null ? tab.kind : `${tab.kind}:${tab.number}`;
    case "pages":
      return tab.pageId === null ? tab.kind : `${tab.kind}:${tab.pageId}`;
    case "side-chat":
      return tab.chatId === null ? tab.kind : `${tab.kind}:${tab.chatId}`;
    default:
      return tab.kind;
  }
};

const NEW_TAB: CaptainTab = { kind: "new-tab" };
const paneWith = (tab: CaptainTab): CaptainPane => ({ tabs: [tab], activeId: tabId(tab) });

export const INITIAL_TABS_STATE: CaptainTabsState = {
  top: paneWith(NEW_TAB),
  bottom: null,
  expanded: null,
};

const COMPANIONS: Partial<Record<CaptainTabKind, CaptainTabKind>> = {
  subagents: "side-chat",
  goals: "services",
};

export const activeTab = (pane: CaptainPane): CaptainTab =>
  pane.tabs.find((tab) => tabId(tab) === pane.activeId) ?? pane.tabs[0] ?? NEW_TAB;

const holds = (pane: CaptainPane | null, id: string) =>
  pane !== null && pane.tabs.some((tab) => tabId(tab) === id);

const upsert = (pane: CaptainPane, tab: CaptainTab): CaptainPane => {
  const id = tabId(tab);
  const tabs = holds(pane, id)
    ? pane.tabs.map((item) => (tabId(item) === id ? tab : item))
    : [...pane.tabs, tab];
  return { tabs, activeId: id };
};

/** Null once the pane is empty. Closing the active tab moves to the one that takes its place. */
const without = (pane: CaptainPane, id: string): CaptainPane | null => {
  const index = pane.tabs.findIndex((tab) => tabId(tab) === id);
  if (index < 0) return pane;
  const tabs = pane.tabs.filter((_, at) => at !== index);
  const neighbour = tabs[index] ?? tabs[index - 1];
  if (neighbour === undefined) return null;
  return { tabs, activeId: pane.activeId === id ? tabId(neighbour) : pane.activeId };
};

const withPane = (
  state: CaptainTabsState,
  id: CaptainPaneId,
  next: CaptainPane | null,
): CaptainTabsState => {
  if (next !== null) return { ...state, [id]: next };
  if (id === "bottom") return { ...state, bottom: null, expanded: null };
  return { top: state.bottom ?? paneWith(NEW_TAB), bottom: null, expanded: null };
};

const openTab = (
  state: CaptainTabsState,
  tab: CaptainTab,
  requested: CaptainPaneId | undefined,
): CaptainTabsState => {
  const id = tabId(tab);
  const reveal = (pane: CaptainPaneId, current: CaptainPane): CaptainTabsState => ({
    ...state,
    [pane]: upsert(current, tab),
    expanded: state.expanded === null ? null : pane,
  });
  // Every pane can hold its own New tab. Anything else shows where it is already open.
  if (tab.kind !== "new-tab") {
    if (holds(state.top, id)) return reveal("top", state.top);
    if (state.bottom !== null && holds(state.bottom, id)) return reveal("bottom", state.bottom);
  }
  if (requested === undefined && COMPANIONS[activeTab(state.top).kind] === tab.kind) {
    return reveal("bottom", state.bottom ?? { tabs: [], activeId: id });
  }
  if (requested === "bottom" && state.bottom !== null) return reveal("bottom", state.bottom);
  return reveal("top", state.top);
};

const openBelow = (state: CaptainTabsState, tab: CaptainTab): CaptainTabsState => {
  const remaining = without(state.top, tabId(tab));
  if (remaining === null) return openTab(state, tab, "top");
  return {
    top: remaining,
    bottom: upsert(state.bottom ?? { tabs: [], activeId: "" }, tab),
    expanded: null,
  };
};

const replaceTab = (
  state: CaptainTabsState,
  paneId: CaptainPaneId,
  from: string,
  tab: CaptainTab,
): CaptainTabsState => {
  const pane = state[paneId];
  const id = tabId(tab);
  if (pane === null || !holds(pane, from)) return openTab(state, tab, paneId);
  const other = paneId === "top" ? state.bottom : state.top;
  if (from !== id && (holds(pane, id) || (tab.kind !== "new-tab" && holds(other, id)))) {
    const opened = openTab(state, tab, paneId);
    const current = opened[paneId];
    return current === null ? opened : withPane(opened, paneId, without(current, from));
  }
  const tabs = pane.tabs.map((item) => (tabId(item) === from ? tab : item));
  return { ...state, [paneId]: { tabs, activeId: pane.activeId === from ? id : pane.activeId } };
};

export const captainTabsReducer = (
  state: CaptainTabsState,
  action: CaptainTabsAction,
): CaptainTabsState => {
  switch (action.type) {
    case "open":
      return openTab(state, action.tab, action.pane);
    case "open-below":
      return openBelow(state, action.tab);
    case "replace":
      return replaceTab(state, action.pane, action.id, action.tab);
    case "activate": {
      const pane = state[action.pane];
      if (pane === null || pane.activeId === action.id || !holds(pane, action.id)) return state;
      return { ...state, [action.pane]: { ...pane, activeId: action.id } };
    }
    case "close": {
      const pane = state[action.pane];
      if (pane === null || !holds(pane, action.id)) return state;
      return withPane(state, action.pane, without(pane, action.id));
    }
    case "toggle-expanded":
      return { ...state, expanded: state.expanded === action.pane ? null : action.pane };
  }
};

const decodeState = Schema.decodeUnknownOption(TabsStateSchema);

const repairPane = (pane: CaptainPane | null): CaptainPane | null => {
  const first = pane?.tabs[0];
  if (pane === null || first === undefined) return null;
  return holds(pane, pane.activeId) ? pane : { ...pane, activeId: tabId(first) };
};

const parseState = (raw: string | null): CaptainTabsState => {
  if (raw === null) return INITIAL_TABS_STATE;
  try {
    const stored = Option.getOrNull(decodeState(JSON.parse(raw)));
    if (stored === null) return INITIAL_TABS_STATE;
    const top = repairPane(stored.top);
    const bottom = repairPane(stored.bottom);
    if (top === null) return { ...INITIAL_TABS_STATE, top: bottom ?? INITIAL_TABS_STATE.top };
    return {
      top,
      bottom,
      expanded: bottom === null && stored.expanded === "bottom" ? null : stored.expanded,
    };
  } catch {
    return INITIAL_TABS_STATE;
  }
};

type TabsStorage = Pick<Storage, "getItem" | "setItem">;

const storageKey = (threadId: string) => `scuttle.captain-tabs.${threadId}`;

/** Tabs for each thread. They stay in memory when storage is missing or rejects a write. */
export const createCaptainTabsStore = (storage: () => TabsStorage = () => localStorage) => {
  const states = new Map<string, CaptainTabsState>();
  const listeners = new Set<() => void>();

  const read = (threadId: string): CaptainTabsState => {
    const known = states.get(threadId);
    if (known !== undefined) return known;
    let raw: string | null = null;
    try {
      raw = storage().getItem(storageKey(threadId));
    } catch {
      raw = null;
    }
    const state = parseState(raw);
    states.set(threadId, state);
    return state;
  };

  const dispatch = (threadId: string, action: CaptainTabsAction): void => {
    const current = read(threadId);
    const next = captainTabsReducer(current, action);
    if (next === current) return;
    states.set(threadId, next);
    try {
      storage().setItem(storageKey(threadId), JSON.stringify(next));
    } catch {
      // The in-memory copy still holds the change.
    }
    for (const listener of listeners) listener();
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  return { read, dispatch, subscribe };
};

export type CaptainTabsStore = ReturnType<typeof createCaptainTabsStore>;

const sharedStore = createCaptainTabsStore();

export interface CaptainTabsController {
  readonly state: CaptainTabsState;
  readonly dispatch: (action: CaptainTabsAction) => void;
}

export function useCaptainTabs(
  threadId: string,
  store: CaptainTabsStore = sharedStore,
): CaptainTabsController {
  const state = useSyncExternalStore(
    store.subscribe,
    () => store.read(threadId),
    () => INITIAL_TABS_STATE,
  );
  return { state, dispatch: (action) => store.dispatch(threadId, action) };
}
