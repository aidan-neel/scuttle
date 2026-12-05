import { useLayoutEffect, useRef } from "react";

const focusDropped = () =>
  document.activeElement === null || document.activeElement === document.body;

export function useNarrowPaneFocus(detailKey: string | null) {
  const lastDetailKey = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (detailKey !== null) lastDetailKey.current = detailKey;
    if (!focusDropped()) return;

    const target =
      detailKey !== null
        ? document.querySelector<HTMLElement>("[data-pull-back]")
        : document.querySelector<HTMLElement>(
            `[data-pull-key="${CSS.escape(lastDetailKey.current ?? "")}"]`,
          );
    target?.focus();
  }, [detailKey]);
}
