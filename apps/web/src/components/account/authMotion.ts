import { useAnimate, useReducedMotion } from "motion/react";
import { easeOut, spring } from "@/lib/motion.ts";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";

const SHAKE = { x: [0, -4, 3, -2, 1, 0] };
const SHAKE_TIMING = { duration: 0.3, ease: easeOut };

export function useShake<T extends HTMLElement>() {
  const [scope, animate] = useAnimate<T>();
  const still = useReducedMotion() === true;

  const shake = () => {
    if (still || isSoftwareRenderer() || scope.current === null) return;
    void animate(scope.current, SHAKE, SHAKE_TIMING);
  };

  return [scope, shake] as const;
}

export const gateEntrance = (order: number) =>
  ({
    initial: { opacity: 0, y: 8 },
    animate: { opacity: 1, y: 0 },
    transition: { ...spring.smooth, delay: 0.06 * order },
  }) as const;

export const SUCCESS_HOLD_MS = 320;
