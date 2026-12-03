import type { ContextMenu } from "@base-ui/react/context-menu";
import { useState } from "react";

const threadIdAt = (target: EventTarget | null) =>
  target instanceof Element
    ? (target.closest("[data-thread-id]")?.getAttribute("data-thread-id") ?? null)
    : null;

export function useThreadRowMenu() {
  const [menuThreadId, setMenuThreadId] = useState<string | null>(null);

  const trackTarget = (event: { readonly target: EventTarget | null }) => {
    setMenuThreadId(threadIdAt(event.target));
  };

  const onOpenChange = (nextOpen: boolean, details: ContextMenu.Root.ChangeEventDetails) => {
    if (!nextOpen) {
      setMenuThreadId(null);
      return;
    }
    const targetId = threadIdAt(details.event.target);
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
