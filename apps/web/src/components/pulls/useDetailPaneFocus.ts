import { useLayoutEffect, useRef } from "react";

const focusDropped = () =>
  document.activeElement === null || document.activeElement === document.body;

const rowToReturnTo = (key: string | null) =>
  key === null
    ? null
    : (document.querySelector<HTMLElement>(`[data-pull-key="${CSS.escape(key)}"]`) ??
      document.querySelector<HTMLElement>('[data-pull-row][tabindex="0"]'));

export function useDetailPaneFocus(detailKey: string | null) {
  const lastDetailKey = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (detailKey !== null) lastDetailKey.current = detailKey;
    if (!focusDropped()) return;

    const target =
      detailKey !== null
        ? document.querySelector<HTMLElement>("[data-pull-back]")
        : rowToReturnTo(lastDetailKey.current);
    target?.focus();
  }, [detailKey]);
}
