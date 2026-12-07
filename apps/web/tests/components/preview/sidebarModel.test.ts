import { describe, expect, it } from "bun:test";
import type { PreviewTab } from "@scuttle/contracts";
import { PreviewTabId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import {
  activePreviewTab,
  applyPreviewClosed,
  applyPreviewUpdated,
  dragSidebarWidth,
  initialSidebarState,
  isSurfaceDisabled,
  keyResizeSidebarWidth,
  mergeLoadedTabs,
  PREVIEW_SIDEBAR,
  parseStoredSidebarWidth,
  recordUserAction,
  resolveSidebarKey,
  setTakenOver,
  type SidebarKeyEvent,
  showSurface,
} from "../../../src/components/preview/sidebarModel.ts";

const makeTab = (id: string, revision: number, url = "http://127.0.0.1:5173/"): PreviewTab => ({
  id: Schema.decodeUnknownSync(PreviewTabId)(id),
  url,
  title: "App",
  loading: false,
  width: 1440,
  height: 900,
  mobile: false,
  colorScheme: "system",
  consoleErrorCount: 0,
  networkErrorCount: 0,
  revision,
  updatedAt: "2026-11-28T10:00:00.000Z",
});

const key = (value: string, overrides: Partial<SidebarKeyEvent> = {}): SidebarKeyEvent => ({
  key: value,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  repeat: false,
  isComposing: false,
  defaultPrevented: false,
  ...overrides,
});

describe("sidebar preview events", () => {
  it("opens the browser surface when an agent opens a new tab", () => {
    const state = showSurface(initialSidebarState("t1"), "changes");
    const next = applyPreviewUpdated({ ...state, open: false }, makeTab("tab_a", 1));
    expect(next.open).toBe(true);
    expect(next.surface).toBe("browser");
    expect(next.selectedId).toBe("tab_a");
  });

  it("adds the tab without opening the panel when it may not open", () => {
    const next = applyPreviewUpdated(initialSidebarState("t1"), makeTab("tab_a", 1), false);
    expect(next.open).toBe(false);
    expect(next.surface).toBe("browser");
    expect(next.selectedId).toBe("tab_a");
  });

  it("keeps the current surface when only the tab revision changes", () => {
    const opened = applyPreviewUpdated(initialSidebarState("t1"), makeTab("tab_a", 1));
    const onChanges = showSurface(opened, "changes");
    const next = applyPreviewUpdated(onChanges, makeTab("tab_a", 2));
    expect(next.surface).toBe("changes");
    expect(next.tabs[0]?.revision).toBe(2);
  });

  it("switches to the browser when an existing tab navigates to a new URL", () => {
    const opened = applyPreviewUpdated(initialSidebarState("t1"), makeTab("tab_a", 1));
    const onChanges = showSurface(opened, "requests");
    const next = applyPreviewUpdated(onChanges, makeTab("tab_a", 2, "http://127.0.0.1:3000/"));
    expect(next.surface).toBe("browser");
  });

  it("stays on the console while the open tab navigates", () => {
    const opened = applyPreviewUpdated(initialSidebarState("t1"), makeTab("tab_a", 1));
    const onConsole = showSurface(opened, "console");
    const next = applyPreviewUpdated(onConsole, makeTab("tab_a", 2, "http://127.0.0.1:3000/"));
    expect(next.surface).toBe("console");
  });

  it("logs each tab change in the browser activity", () => {
    let state = applyPreviewUpdated(initialSidebarState("t1"), makeTab("tab_a", 1));
    state = applyPreviewUpdated(state, makeTab("tab_a", 2, "http://127.0.0.1:5173/login"));
    expect(state.activity.entries.map((entry) => entry.event)).toEqual([
      { kind: "opened", url: "127.0.0.1:5173" },
      { kind: "navigated", url: "127.0.0.1:5173/login" },
    ]);
  });

  it("logs tabs that were already open when the thread loads, once each", () => {
    const loaded = [makeTab("tab_a", 3)];
    let state = mergeLoadedTabs(initialSidebarState("t1"), loaded);
    state = mergeLoadedTabs(state, loaded);
    expect(state.activity.entries.map((entry) => entry.event)).toEqual([
      { kind: "opened", url: "127.0.0.1:5173" },
    ]);
  });

  it("falls back to the newest remaining tab after the selected tab closes", () => {
    let state = applyPreviewUpdated(initialSidebarState("t1"), makeTab("tab_a", 1));
    state = applyPreviewUpdated(state, makeTab("tab_b", 1, "http://127.0.0.1:3000/"));
    state = applyPreviewClosed(state, "tab_b");
    expect(state.selectedId).toBeNull();
    expect(activePreviewTab(state)?.url).toBe("http://127.0.0.1:5173/");
  });

  it("returns the same state when an unknown tab closes", () => {
    const state = initialSidebarState("t1");
    expect(applyPreviewClosed(state, "tab_x")).toBe(state);
  });
});

describe("browser takeover", () => {
  const AT = "2026-12-07T10:42:00.000Z";

  it("hands control to the user on their first input and logs the takeover once", () => {
    let state = recordUserAction(initialSidebarState("t1"), { kind: "click", x: 4, y: 8 }, AT);
    state = recordUserAction(state, { kind: "press", key: "Enter" }, AT);
    expect(state.takenOver).toBe(true);
    expect(state.activity.entries.map((entry) => entry.event.kind)).toEqual([
      "take-over",
      "click",
      "press",
    ]);
  });

  it("takes over and hands back from the strip, ignoring a repeat of either", () => {
    const initial = initialSidebarState("t1");
    expect(setTakenOver(initial, false, AT)).toBe(initial);
    const taken = setTakenOver(initial, true, AT);
    expect(setTakenOver(taken, true, AT)).toBe(taken);
    const back = setTakenOver(taken, false, AT);
    expect(back.takenOver).toBe(false);
    expect(back.activity.entries.map((entry) => entry.event.kind)).toEqual([
      "take-over",
      "hand-back",
    ]);
  });
});

describe("surface availability", () => {
  it("disables git surfaces only outside a Git repository", () => {
    expect(isSurfaceDisabled("changes", "not-a-repo")).toBe(true);
    expect(isSurfaceDisabled("requests", "not-a-repo")).toBe(true);
    expect(isSurfaceDisabled("changes", "unknown")).toBe(false);
    expect(isSurfaceDisabled("browser", "not-a-repo")).toBe(false);
    expect(isSurfaceDisabled("console", "not-a-repo")).toBe(false);
  });
});

describe("sidebar width", () => {
  it("widens when the handle is dragged left and clamps to the limits", () => {
    expect(dragSidebarWidth(560, 900, 800)).toBe(660);
    expect(dragSidebarWidth(560, 900, 100)).toBe(PREVIEW_SIDEBAR.max);
    expect(dragSidebarWidth(560, 900, 1400)).toBe(PREVIEW_SIDEBAR.min);
  });

  it("maps arrow, Home, and End keys to widths and ignores other keys", () => {
    expect(keyResizeSidebarWidth(560, "ArrowLeft")).toBe(576);
    expect(keyResizeSidebarWidth(560, "ArrowRight")).toBe(544);
    expect(keyResizeSidebarWidth(560, "Home")).toBe(PREVIEW_SIDEBAR.min);
    expect(keyResizeSidebarWidth(560, "End")).toBe(PREVIEW_SIDEBAR.max);
    expect(keyResizeSidebarWidth(560, "Enter")).toBeNull();
  });

  it("falls back to the initial width for missing or invalid stored values", () => {
    expect(parseStoredSidebarWidth(null)).toBe(PREVIEW_SIDEBAR.initial);
    expect(parseStoredSidebarWidth("wide")).toBe(PREVIEW_SIDEBAR.initial);
    expect(parseStoredSidebarWidth("-4")).toBe(PREVIEW_SIDEBAR.initial);
    expect(parseStoredSidebarWidth("5000")).toBe(PREVIEW_SIDEBAR.max);
    expect(parseStoredSidebarWidth("612.4")).toBe(612);
  });
});

describe("sidebar shortcuts", () => {
  it("maps B, D, and P to surfaces and Escape to close", () => {
    expect(resolveSidebarKey(key("b"), false, true)).toEqual({ kind: "show", surface: "browser" });
    expect(resolveSidebarKey(key("d"), false, true)).toEqual({ kind: "show", surface: "changes" });
    expect(resolveSidebarKey(key("p"), false, true)).toEqual({ kind: "show", surface: "requests" });
    expect(resolveSidebarKey(key("c"), false, true)).toEqual({ kind: "show", surface: "console" });
    expect(resolveSidebarKey(key("s"), false, true)).toEqual({
      kind: "show",
      surface: "simulator",
    });
    expect(resolveSidebarKey(key("Escape"), false, true)).toEqual({ kind: "close" });
  });

  it("opens a panel while none is open, and leaves Escape to the rest of the page", () => {
    expect(resolveSidebarKey(key("d"), false, false)).toEqual({ kind: "show", surface: "changes" });
    expect(resolveSidebarKey(key("Escape"), false, false)).toBeNull();
  });

  it("ignores keys with modifiers so Ctrl+B keeps toggling the left sidebar", () => {
    expect(resolveSidebarKey(key("b", { ctrlKey: true }), false, true)).toBeNull();
    expect(resolveSidebarKey(key("b", { metaKey: true }), false, true)).toBeNull();
    expect(resolveSidebarKey(key("B", { shiftKey: true }), false, true)).toBeNull();
  });

  it("ignores repeats, IME composition, handled events, and blocked focus", () => {
    expect(resolveSidebarKey(key("d", { repeat: true }), false, true)).toBeNull();
    expect(resolveSidebarKey(key("d", { isComposing: true }), false, true)).toBeNull();
    expect(resolveSidebarKey(key("d", { defaultPrevented: true }), false, true)).toBeNull();
    expect(resolveSidebarKey(key("d"), true, true)).toBeNull();
    expect(resolveSidebarKey(key("x"), false, true)).toBeNull();
  });
});
