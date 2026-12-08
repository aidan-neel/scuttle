import { Component, type RefObject } from "react";
import type { TurnWindow } from "./turnWindow.ts";
import type { ScrollHold } from "./useStickToBottom.ts";

interface PlaceKeeperProps {
  readonly window: TurnWindow;
  readonly held: RefObject<boolean>;
  readonly scrollHold: ScrollHold;
}

type Restore = (() => void) | null;

/**
 * Keeps the reader on the same content when a held turn window change mounts turns or "Show
 * earlier messages" above them. It notes the place in the commit, right before the DOM changes,
 * so the change can render in a transition instead of inside `flushSync`. Only a class component
 * can read the DOM at that point.
 */
export class PlaceKeeper extends Component<PlaceKeeperProps, unknown, Restore> {
  override getSnapshotBeforeUpdate(prev: Readonly<PlaceKeeperProps>): Restore {
    const { window, held, scrollHold } = this.props;
    if (!held.current || prev.window === window) return null;
    held.current = false;
    return prev.window.threadId === window.threadId ? scrollHold.holdPlace() : null;
  }

  override componentDidUpdate(
    _prev: Readonly<PlaceKeeperProps>,
    _state: unknown,
    restore: Restore,
  ) {
    restore?.();
  }

  override render() {
    return null;
  }
}
