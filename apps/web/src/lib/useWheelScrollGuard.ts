import { type RefObject, useEffect } from "react";

const WHEEL_IDLE_MS = 120;

export function useWheelScrollGuard(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = ref.current;
    if (el === null) return;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const clear = () => {
      timer = null;
      delete el.dataset["wheelScrolling"];
    };

    const onWheel = () => {
      if (el.dataset["wheelScrolling"] === undefined) {
        el.dataset["wheelScrolling"] = "";
      }
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(clear, WHEEL_IDLE_MS);
    };

    el.addEventListener("wheel", onWheel, { passive: true });
    return () => {
      el.removeEventListener("wheel", onWheel);
      if (timer !== null) clearTimeout(timer);
      delete el.dataset["wheelScrolling"];
    };
  }, [ref]);
}
