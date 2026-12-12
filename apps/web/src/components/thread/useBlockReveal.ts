import { useLayoutEffect, useRef } from "react";
import { easeOut, prefersSmooth } from "@/lib/motion.ts";

const BLOCK_REVEAL: Keyframe[] = [{ opacity: 0 }, { opacity: 1 }];
const BLOCK_REVEAL_TIMING = { duration: 160, easing: `cubic-bezier(${easeOut.join(",")})` };

const MESSAGE_REVEAL: Keyframe[] = [
  {
    opacity: 0,
    transform: "translateY(9px) scale(0.964)",
    easing: "cubic-bezier(0.22, 0.65, 0.25, 1)",
  },
  { opacity: 1, transform: "translateY(-0.9px) scale(1.003)", offset: 0.7, easing: "ease-out" },
  { opacity: 1, transform: "none" },
];

export function useBlockReveal(reveal: "message" | "block") {
  const bodyRef = useRef<HTMLDivElement>(null);
  const seenRef = useRef<WeakSet<Element> | null>(null);

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (body === null) return;

    const firstCommit = seenRef.current === null;
    const seen = seenRef.current ?? new WeakSet<Element>();
    seenRef.current = seen;
    let delay = 0;
    for (const block of body.children) {
      if (seen.has(block)) continue;

      seen.add(block);
      if (firstCommit || !prefersSmooth()) continue;
      if (reveal === "message") {
        block.animate(MESSAGE_REVEAL, {
          duration: 340,
          delay,
          fill: "backwards",
        });
        delay = Math.min(delay + 85, 255);
      } else {
        block.animate(BLOCK_REVEAL, BLOCK_REVEAL_TIMING);
      }
    }
  });

  return bodyRef;
}
