import type { ContextMenu } from "@base-ui/react/context-menu";
import { useRef, useState } from "react";

const threadIdAt = (target: EventTarget | null) =>
  target instanceof Element
    ? (target.closest("[data-thread-id]")?.getAttribute("data-thread-id") ?? null)
    : null;

export function useThreadRowMenu() {
  const [menuThreadId, setMenuThreadId] = useState<string | null>(null);
  const pressedThreadId = useRef<string | null>(null);

  const trackTarget = (event: { readonly target: EventTarget | null }) => {
    pressedThreadId.current = threadIdAt(event.target);
  };

  const onOpenChange = (nextOpen: boolean, details: ContextMenu.Root.ChangeEventDetails) => {
    // The popup stays mounted through its close; unmounting it would pull focus out of a dialog an item just opened.
    if (!nextOpen) {
      pressedThreadId.current = null;
      return;
    }
    const targetId = threadIdAt(details.event.target) ?? pressedThreadId.current;
    if (targetId === null) {
      details.cancel();
      return;
    }
    setMenuThreadId(targetId);
  };

  return {
    menuThreadId,
    onOpenChange,
    triggerProps: { onContextMenu: trackTarget, onTouchStart: trackTarget },
  };
}
