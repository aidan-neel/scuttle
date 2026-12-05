import { useSyncExternalStore } from "react";

export const NARROW_VIEWPORT_QUERY = "(width < 48rem)";

export interface SidebarVisibility {
  readonly railOpen: boolean;
  readonly drawerOpen: boolean;
}

export const SIDEBAR_DRAWER_ATTRIBUTE = "data-sidebar-drawer";

export const OTHER_OPEN_DIALOG = `[role="dialog"]:not([${SIDEBAR_DRAWER_ATTRIBUTE}])`;

interface SidebarToggleContext {
  readonly isNarrow: boolean;
  readonly otherDialogOpen: boolean;
}

export const toggleSidebarVisibility = (
  visibility: SidebarVisibility,
  { isNarrow, otherDialogOpen }: SidebarToggleContext,
): SidebarVisibility => {
  if (!isNarrow) return { railOpen: !visibility.railOpen, drawerOpen: false };
  if (otherDialogOpen) return visibility;

  return { railOpen: visibility.railOpen, drawerOpen: !visibility.drawerOpen };
};

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
  );
}
