import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { isEditableElement } from "@/lib/globalShortcuts.ts";
import { getPlatformApi, usePlatformEvents } from "@/lib/platformEvents.ts";
import {
  activePreviewTab,
  applyPreviewClosed,
  applyPreviewUpdated,
  initialSidebarState,
  type LaunchableSurface,
  mergeLoadedTabs,
  resolveSidebarKey,
  type SidebarState,
  type SidebarSurface,
  selectPreviewTab,
  showSurface,
} from "./sidebarModel.ts";

const SHORTCUT_BLOCKERS =
  '[role="application"], [role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"]';

const TOOLTIP = "[data-tooltip-popup]";
const PANEL_CONTROLS = "header, [data-side-pane]";

const showsOwnTooltip = (target: EventTarget | null) =>
  target instanceof Element &&
  target.closest(PANEL_CONTROLS) === null &&
  target.closest("[data-popup-open]") !== null;

const shortcutsBlocked = (target: EventTarget | null) =>
  isEditableElement(target) ||
  (target instanceof Element && target.closest(SHORTCUT_BLOCKERS) !== null) ||
  document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]') !== null;

export function useThreadSidebar(threadId: string, mayOpen: () => boolean) {
  const [state, setState] = useState(() => initialSidebarState(threadId));
  const current = state.threadId === threadId ? state : initialSidebarState(threadId);
  if (state.threadId !== threadId) setState(current);

  const update = (change: (s: SidebarState) => SidebarState) =>
    setState((s) => (s.threadId === threadId ? change(s) : s));

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const loaded = await (await getPlatformApi()).listPreviewTabs(threadId);
        if (active) {
          setState((s) => (s.threadId === threadId ? mergeLoadedTabs(s, loaded) : s));
        }
      } catch {
        // Live preview.updated events still populate the list.
      }
    })();
    return () => {
      active = false;
    };
  }, [threadId]);

  usePlatformEvents((event) => {
    if (event.kind === "preview.updated") {
      if (event.tab.threadId !== threadId) return;
      const allowed = mayOpen();
      update((s) => applyPreviewUpdated(s, event.tab, allowed));
    } else if (event.kind === "preview.closed") {
      update((s) => applyPreviewClosed(s, event.tabId));
    }
  });

  return {
    open: current.open,
    surface: current.surface,
    tabs: current.tabs,
    activeTab: activePreviewTab(current),
    tabCount: current.tabs.length,
    setOpen: (open: boolean) => update((s) => ({ ...s, open })),
    show: (surface: SidebarSurface) => update((s) => showSurface(s, surface)),
    selectTab: (tabId: string) => update((s) => selectPreviewTab(s, tabId)),
  };
}

export type ThreadSidebarController = ReturnType<typeof useThreadSidebar>;

export function useSidebarShortcuts(
  paneOpen: boolean,
  onShow: (surface: LaunchableSurface) => void,
  onClose: () => void,
) {
  const latest = useRef({ paneOpen, onShow, onClose });
  useLayoutEffect(() => {
    latest.current = { paneOpen, onShow, onClose };
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const { paneOpen, onShow, onClose } = latest.current;
      const action = resolveSidebarKey(event, shortcutsBlocked(event.target), paneOpen);
      if (action === null) return;
      event.preventDefault();
      if (action.kind === "close") onClose();
      else onShow(action.surface);
    };
    // An open tooltip closes on Escape and stops the event before it reaches the window.
    const onEscapeUnderTooltip = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector(TOOLTIP) === null) return;
      if (!showsOwnTooltip(event.target)) onKeyDown(event);
    };
    window.addEventListener("keydown", onEscapeUnderTooltip, { capture: true });
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onEscapeUnderTooltip, { capture: true });
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);
}
