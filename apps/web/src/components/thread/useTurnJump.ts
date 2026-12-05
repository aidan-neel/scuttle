import type { ThreadTurn } from "@scuttle/contracts";
import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";

const HOLD_MS = 1_500;
const RELEASE_EVENTS = ["wheel", "touchstart", "pointerdown"] as const;
const FLASH_ANIMATION = "turn-flash";

/**
 * WebKit has no scroll anchoring, so turns that get their real height after the jump would move
 * the target. Keeps it at the top until that settles or the reader scrolls.
 */
const holdAtTop = (scroller: HTMLElement, article: HTMLElement): (() => void) => {
  const align = () => article.scrollIntoView({ block: "start" });
  const observer = new ResizeObserver(align);
  const content = scroller.firstElementChild;
  if (content !== null) observer.observe(content);

  let timer = 0;
  const release = () => {
    observer.disconnect();
    window.clearTimeout(timer);
    for (const type of RELEASE_EVENTS) scroller.removeEventListener(type, release);
  };
  timer = window.setTimeout(release, HOLD_MS);
  for (const type of RELEASE_EVENTS) scroller.addEventListener(type, release, { passive: true });

  align();
  return release;
};

const flash = (article: HTMLElement) => {
  article.removeAttribute("data-turn-flash");
  // Reading layout between the two writes restarts the animation for a turn flashed again.
  article.getBoundingClientRect();
  article.setAttribute("data-turn-flash", "");

  const done = (event: AnimationEvent) => {
    if (event.animationName !== FLASH_ANIMATION) return;
    article.removeAttribute("data-turn-flash");
    article.removeEventListener("animationend", done);
  };
  article.addEventListener("animationend", done);
};

interface TurnJumpInput {
  /** The turn a search hit asked for, until `onHandled` clears the request. */
  readonly turnId: string | undefined;
  /** False while the view shows a cached copy that may not have the turn yet. */
  readonly settled: boolean;
  readonly turns: ReadonlyArray<Pick<ThreadTurn, "id">>;
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly unpin: () => void;
  readonly onHandled: () => void;
}

/**
 * Scrolls a search hit's turn to the top of the view and flashes it. Returns the turn the list
 * must mount. Call it after `useStickToBottom`, whose scroll to the end on open runs first.
 */
export function useTurnJump({
  turnId,
  settled,
  turns,
  scrollRef,
  unpin,
  onHandled,
}: TurnJumpInput): string | null {
  const target = turnId !== undefined && turns.some((turn) => turn.id === turnId) ? turnId : null;
  const releaseRef = useRef<(() => void) | null>(null);

  // Keyed on the request alone: StrictMode's second mount scrolls to the end again, so the jump
  // must run again too, but a re-render while the param is being cleared must not.
  useLayoutEffect(() => {
    if (turnId === undefined || !settled) return;

    onHandled();
    const scroller = scrollRef.current;
    const selector = target === null ? null : `article[data-turn-id="${CSS.escape(target)}"]`;
    const article = selector === null ? null : scroller?.querySelector<HTMLElement>(selector);
    if (!scroller || !article) return;

    releaseRef.current?.();
    unpin();
    releaseRef.current = holdAtTop(scroller, article);
    flash(article);
  }, [turnId, settled]);

  useEffect(() => () => releaseRef.current?.(), []);

  return target;
}
