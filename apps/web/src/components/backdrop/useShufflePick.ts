import { useEffect, useState } from "react";
import { EMPTY_BAG, parseBag, type ShuffleBag } from "./shuffle";

function readBag(key: string) {
  try {
    return parseBag(sessionStorage.getItem(key));
  } catch {
    return EMPTY_BAG;
  }
}

export function useShufflePick<T extends { readonly bag: ShuffleBag }>(
  key: string,
  draw: (bag: ShuffleBag, random: () => number) => T,
  preview = false,
) {
  const [pick] = useState(() => draw(readBag(key), Math.random));

  useEffect(() => {
    if (preview) return;
    try {
      sessionStorage.setItem(key, JSON.stringify(pick.bag));
    } catch {
      // Storage can be full or blocked; the next view simply reshuffles.
    }
  }, [key, pick, preview]);

  return pick;
}
