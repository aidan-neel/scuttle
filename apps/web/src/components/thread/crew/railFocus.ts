import { PrRailContext } from "../prRail.ts";
import { createContext, type RefObject, use } from "react";
import { setCrewRailOpen } from "@/lib/crewRail.ts";
import { isEditableElement } from "@/lib/globalShortcuts.ts";

export const FOCUSABLE =
  'a[href], button, input, select, textarea, summary, [contenteditable="true"], [tabindex]:not([tabindex="-1"])';

const RAIL = "[data-crew-rail]";
const COMPOSER = "[data-composer-input]";
const OWNS_ESCAPE = '[role="dialog"], [role="menu"], [role="listbox"]';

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

/** Closes the rail. Focus that was in the rail goes back to its toggle; focus elsewhere stays put. */
export function useCloseCrewRail(): () => void {
  const focus = use(RailFocusContext);
  const rail = use(PrRailContext);
  return () => {
    const active = document.activeElement;
    const stranded = active === null || active === document.body || active.closest(RAIL) !== null;
    if (rail?.pr) rail.select(null);
    else setCrewRailOpen(false);
    if (!stranded) return;
    const opener = focus?.opener.current;
    const target = opener?.isConnected === true ? opener : focus?.home.current;
    target?.focus();
  };
}

/**
 * Moves focus off `from`, which is leaving or going under the rail, to the nearest control in
 * `scope` that can still take it: the next one in reading order, else the one before.
 */
export function handFocusOn(from: Element, scope: Element): void {
  const usable = [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => !from.contains(el) && el.closest("[inert], [hidden]") === null,
  );
  const next = usable.find(
    (el) => (from.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
  );
  (next ?? usable.at(-1))?.focus({ preventScroll: true });
}

interface EscapeTarget {
  readonly inRail: boolean;
  readonly inComposer: boolean;
  readonly editable: boolean;
  readonly ownsEscape: boolean;
}

export type RailEscape = "close" | "after-others" | "ignore";

/**
 * One Escape order. In the rail, Escape closes it. A menu, dialog, or other text field keeps its
 * own Escape. Anywhere else the rail goes last: an open question panel, then the composer's
 * palette or Stop, get the key first, and the rail closes only if none of them took it.
 */
export const railEscapeFor = (target: EscapeTarget): RailEscape => {
  if (target.inRail) return "close";
  if (target.ownsEscape) return "ignore";
  if (target.editable && !target.inComposer) return "ignore";
  return "after-others";
};

const describeEscapeTarget = (target: EventTarget | null): EscapeTarget => {
  const el = target instanceof Element ? target : null;
  return {
    inRail: el?.closest(RAIL) != null,
    inComposer: el?.closest(COMPOSER) != null,
    editable: isEditableElement(target),
    ownsEscape: el?.closest(OWNS_ESCAPE) != null,
  };
};

/** The rail's document keydown listener for Escape, following `railEscapeFor`. */
export const railEscapeListener =
  (close: () => void) =>
  (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
    const route = railEscapeFor(describeEscapeTarget(event.target));
    if (route === "ignore") return;
    if (route === "close") {
      event.preventDefault();
      close();
      return;
    }
    // A listener added while the event is on its way runs after every window listener already
    // there, so the question panel's handler has had its turn by the time this one decides.
    const settle = (late: Event) => {
      window.removeEventListener("keydown", settle);
      if (late === event && !event.defaultPrevented) close();
    };
    window.addEventListener("keydown", settle);
  };
