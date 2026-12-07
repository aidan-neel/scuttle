import { cancelFrame, frame, motion, useIsPresent } from "motion/react";
import { type ReactNode, use, useEffectEvent, useLayoutEffect, useRef } from "react";
import { crossfade, fadeAway } from "@/lib/motion.ts";
import { LEAD_FACE_SPOT, LeadFaceLandedContext } from "./botGutter.ts";

const FACE_FADE = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0, transition: fadeAway },
  transition: crossfade,
} as const;

const SHOWN = 0.99;
const LAND_WAIT_MS = 1_000;

/** The opacity the face's ancestors paint it at: a landing turn and its work row fade in. */
const shownBy = (face: HTMLElement) => {
  let opacity = 1;
  for (let node = face.parentElement; node !== null; node = node.parentElement) {
    opacity *= Number(getComputedStyle(node).opacity);
  }

  return opacity;
};

/**
 * The Lead's face on its turn's work row. It stays in one spot from Working for through the reply
 * and never travels: when a newer turn takes it, this face fades out where it sits only once the
 * new turn has faded in around its own face. A face kept across a turn's new id, as when the
 * server replaces an optimistic turn, lands again under that id. The parent must be `relative` and
 * as tall as the row's line.
 */
export function LeadMark({ turnId, face }: { readonly turnId: string; readonly face: ReactNode }) {
  const present = useIsPresent();
  const landed = use(LeadFaceLandedContext);
  const node = useRef<HTMLSpanElement | null>(null);
  const land = useEffectEvent(() => landed(turnId));

  useLayoutEffect(() => {
    const element = node.current;
    if (element === null) return;
    const giveUpAt = performance.now() + LAND_WAIT_MS;
    const check = () => {
      if (shownBy(element) < SHOWN && performance.now() < giveUpAt) {
        frame.read(check);
        return;
      }
      land();
    };
    check();

    return () => cancelFrame(check);
  }, [turnId]);

  return (
    <motion.span
      ref={node}
      data-lead-slot=""
      data-leaving={present ? undefined : ""}
      aria-hidden
      {...FACE_FADE}
      className={LEAD_FACE_SPOT}
    >
      {face}
    </motion.span>
  );
}
