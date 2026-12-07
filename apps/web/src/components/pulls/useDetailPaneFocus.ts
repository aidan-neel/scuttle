import { useLayoutEffect, useRef } from "react";

const focusDropped = (detailKey: string | null) => {
  const active = document.activeElement;
  if (active === null || active === document.body) return true;
  return detailKey === null && active.closest("[data-pull-detail]") !== null;
};

const rowToReturnTo = (key: string | null) =>
  key === null
    ? null
    : (document.querySelector<HTMLElement>(`[data-pull-key="${CSS.escape(key)}"]`) ??
      document.querySelector<HTMLElement>('[data-pull-row][tabindex="0"]'));

const focusTarget = (detailKey: string | null, lastDetailKey: string | null, split: boolean) => {
  if (detailKey === null) return rowToReturnTo(lastDetailKey);
  return split ? rowToReturnTo(detailKey) : document.querySelector<HTMLElement>("[data-pull-back]");
};

export function useDetailPaneFocus(detailKey: string | null, split: boolean) {
  const lastDetailKey = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (detailKey !== null) lastDetailKey.current = detailKey;
    if (!focusDropped(detailKey)) return;

    focusTarget(detailKey, lastDetailKey.current, split)?.focus();
  }, [detailKey, split]);
}
