import { useSyncExternalStore } from "react";

export const NARROW_VIEWPORT_QUERY = "(width < 48rem)";

export interface SidebarVisibility {
  readonly railOpen: boolean;
  readonly drawerOpen: boolean;
}

export const toggleSidebarVisibility = (
  visibility: SidebarVisibility,
  isNarrow: boolean,
): SidebarVisibility =>
  isNarrow
    ? { railOpen: visibility.railOpen, drawerOpen: !visibility.drawerOpen }
    : { railOpen: !visibility.railOpen, drawerOpen: false };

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
