import { createContext, type RefObject, use } from "react";
import { setCrewRailOpen } from "@/lib/crewRail.ts";

export interface RailFocus {
  /** The toggle that last opened or closed the rail. */
  readonly opener: RefObject<HTMLElement | null>;
  /** The header toggle, for a rail that opened with the page. */
  readonly home: RefObject<HTMLElement | null>;
}

export const RailFocusContext = createContext<RailFocus | null>(null);

export function useRememberRailOpener(): (toggle: HTMLElement) => void {
  const focus = use(RailFocusContext);
  return (toggle) => {
    if (focus !== null) focus.opener.current = toggle;
  };
}

export function useCloseCrewRail(): () => void {
  const focus = use(RailFocusContext);
  return () => {
    setCrewRailOpen(false);
    const opener = focus?.opener.current;
    const target = opener?.isConnected === true ? opener : focus?.home.current;
    target?.focus();
  };
}
