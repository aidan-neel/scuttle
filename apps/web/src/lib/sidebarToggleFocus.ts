import { focusIsLost } from "./editorReturnFocus.ts";

export type SidebarToggle = "collapse" | "expand";

const isInert = (element: Element) => element.closest("[inert]") !== null;

// Collapsing the sidebar makes it inert, and expanding it makes every Expand sidebar button inert,
// so the control that was used drops focus to <body>. Hand focus to the toggle that is now shown.
export function handOffSidebarToggleFocus(shown: SidebarToggle) {
  const active = document.activeElement;
  if (!focusIsLost() && active !== null && !isInert(active)) return;

  const toggles = document.querySelectorAll<HTMLElement>(`[data-sidebar-toggle="${shown}"]`);
  const target = [...toggles].find(
    (toggle) => !isInert(toggle) && toggle.getClientRects().length > 0,
  );
  target?.focus();
}
