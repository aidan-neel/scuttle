import { focusIsLost } from "./editorReturnFocus.ts";

export type SidebarToggle = "collapse" | "expand";

const GOING_INERT: Record<SidebarToggle, string> = {
  expand: "[data-sidebar-rail]",
  collapse: '[data-sidebar-toggle="expand"]',
};

const isInert = (element: Element) => element.closest("[inert]") !== null;

// Collapsing makes the rail inert, and expanding makes every Expand sidebar button inert. Read this
// before the toggle: true when focus sits in the part that is about to go inert.
export const focusGoesInert = (shown: SidebarToggle) =>
  document.activeElement?.closest(GOING_INERT[shown]) != null;

// Hand focus to the toggle that is now shown, unless it already landed on another live control.
export function focusShownSidebarToggle(shown: SidebarToggle) {
  const active = document.activeElement;
  if (!focusIsLost() && active !== null && !isInert(active)) return;

  const toggles = document.querySelectorAll<HTMLElement>(`[data-sidebar-toggle="${shown}"]`);
  const target = [...toggles].find(
    (toggle) => !isInert(toggle) && toggle.getClientRects().length > 0,
  );
  target?.focus();
}
