import { inView, stagger } from "motion";
import { useAnimate } from "motion/react-mini";
import { useLayoutEffect, useSyncExternalStore } from "react";

const query = () => window.matchMedia("(prefers-reduced-motion: reduce)");

function subscribe(update: () => void) {
  const media = query();
  media.addEventListener("change", update);
  return () => media.removeEventListener("change", update);
}

export const useStill = () =>
  useSyncExternalStore(
    subscribe,
    () => query().matches,
    () => true,
  );

export function useReveal<T extends HTMLElement>(selector: string, interval = 0.09) {
  const [scope, animate] = useAnimate<T>();
  const still = useStill();
  useLayoutEffect(() => {
    if (still) return;
    return inView(
      scope.current,
      () => {
        animate(
          selector,
          { opacity: [0, 1], transform: ["translateY(9px)", "translateY(0)"] },
          { duration: 0.42, ease: "easeOut", delay: stagger(interval) },
        );
      },
      { margin: "0px 0px 20px 0px" },
    );
  }, [animate, scope, selector, interval, still]);
  return scope;
}
