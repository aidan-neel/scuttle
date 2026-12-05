import { type RefObject, useEffect } from "react";
import { FOCUSABLE, handFocusOn } from "./railFocus.ts";

const COVERED = 0.5;

/** The overlay's untransformed box as margins inside `root`, so a slide never skews it. */
const insetWithin = (root: HTMLElement, overlay: HTMLElement) =>
  [
    overlay.offsetTop,
    root.clientWidth - overlay.offsetLeft - overlay.offsetWidth,
    root.clientHeight - overlay.offsetTop - overlay.offsetHeight,
    overlay.offsetLeft,
  ]
    .map((gap) => `${-Math.max(0, Math.round(gap))}px`)
    .join(" ");

/**
 * Takes the controls an overlay mostly hides out of the Tab order while it is open, so the
 * keyboard never lands on something the reader cannot see. Focus on a control that goes under
 * moves on to the nearest visible one. Coverage is checked again on resize, and for any control
 * that takes focus without having been seen yet. Only marks controls it found interactive, and
 * gives back exactly those.
 */
export function useCoveredInert(
  cover: RefObject<HTMLElement | null>,
  content: RefObject<HTMLElement | null>,
  active: boolean,
) {
  useEffect(() => {
    const overlay = cover.current;
    const scope = content.current;
    const root = scope?.parentElement;
    if (!active || overlay === null || scope === null || !(root instanceof HTMLElement)) return;
    if (overlay.offsetParent !== root) return;

    const marked = new Set<Element>();
    const settle = (entries: ReadonlyArray<IntersectionObserverEntry>) => {
      let stranded: Element | null = null;
      for (const { target, intersectionRatio } of entries) {
        const hidden = intersectionRatio >= COVERED;
        if (hidden === marked.has(target)) continue;
        if (!hidden) {
          marked.delete(target);
          target.removeAttribute("inert");
          continue;
        }
        if (target.hasAttribute("inert")) continue;
        if (target.contains(document.activeElement)) stranded = target;
        marked.add(target);
        target.setAttribute("inert", "");
      }
      if (stranded !== null) handFocusOn(stranded, scope);
    };

    let watcher: IntersectionObserver | null = null;
    const observeWithin = (node: Element) => {
      if (node.matches(FOCUSABLE)) watcher?.observe(node);
      for (const el of node.querySelectorAll(FOCUSABLE)) watcher?.observe(el);
    };
    const watch = () => {
      watcher?.disconnect();
      const rootMargin = insetWithin(root, overlay);
      watcher = new IntersectionObserver(settle, { root, rootMargin, threshold: [0, COVERED] });
      observeWithin(scope);
    };
    const onFocusIn = (event: FocusEvent) => {
      if (event.target instanceof Element && scope.contains(event.target)) {
        watcher?.observe(event.target);
      }
    };

    const additions = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof Element) observeWithin(node);
        }
      }
    });
    const resizes = new ResizeObserver(watch);
    resizes.observe(overlay);
    resizes.observe(root);
    additions.observe(scope, { childList: true, subtree: true });
    document.addEventListener("focusin", onFocusIn);
    watch();

    return () => {
      resizes.disconnect();
      additions.disconnect();
      document.removeEventListener("focusin", onFocusIn);
      watcher?.disconnect();
      for (const el of marked) el.removeAttribute("inert");
    };
  }, [active, content, cover]);
}
