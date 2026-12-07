import {
  AnimatePresence,
  type AnimationPlaybackControlsWithThen,
  animate,
  type MotionValue,
  motion,
  usePresence,
} from "motion/react";
import { type ReactNode, use, useEffect, useEffectEvent, useRef } from "react";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { crossfade, fadeAway } from "@/lib/motion.ts";
import { afterLanding, FollowTravelContext } from "@/lib/useMeasuredHeight.ts";
import { cn } from "@/lib/utils";
import { BOT_INLINE_AVATAR, BOT_INLINE_ROOM } from "./botGutter.ts";

/**
 * The reply's inline avatar fades outside the room's height reveal, riding just above the reply's
 * first line as the room opens or closes, so text never slides under it. It stays lit while the
 * live tail's row, which carries the next avatar, opens past half its height, so the Lead's face
 * is lit somewhere on every frame of the hand-off. An arriving face shows only as much as the
 * reply it sits beside, and a leaving one fades out once the view that follows the end lands.
 */
const INLINE_FACE_FADE = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  transition: crossfade,
} as const;
const INLINE_FACE_EXIT = { ...fadeAway, delay: 0.1 } as const;

/**
 * The Lead's avatar above a reply below the gutter breakpoint, and the room it keeps there. The
 * face takes the reply's `opacity`, so it never shows before the reply's text does.
 */
export function InlineAvatar({
  avatar,
  opacity,
}: {
  readonly avatar: ReactNode;
  readonly opacity: MotionValue<number>;
}) {
  const shown = avatar !== null && avatar !== undefined;

  return (
    <>
      <AnimatePresence initial={false}>
        {shown && (
          <HeightReveal key="room" className={cn(BOT_INLINE_ROOM, "mb-0")}>
            <div className="h-8" />
          </HeightReveal>
        )}
      </AnimatePresence>
      <AnimatePresence initial={false}>
        {shown && <InlineFace key="face" avatar={avatar} opacity={opacity} />}
      </AnimatePresence>
    </>
  );
}

/**
 * The fade out starts once per leave: `usePresence` hands out a new `safeToRemove` on every render,
 * and a fade restarted on each re-render would never finish while the transcript keeps rendering.
 */
function InlineFace({
  avatar,
  opacity,
}: {
  readonly avatar: ReactNode;
  readonly opacity: MotionValue<number>;
}) {
  const [present, safeToRemove] = usePresence();
  const travelLeft = use(FollowTravelContext);
  const face = useRef<HTMLDivElement | null>(null);
  const removed = useEffectEvent(() => safeToRemove?.());
  const travelling = useEffectEvent(() => travelLeft());

  useEffect(() => {
    if (present || face.current === null) return;
    const element = face.current;
    let fade: AnimationPlaybackControlsWithThen | null = null;
    const cancel = afterLanding(travelling, () => {
      fade = animate(element, { opacity: 0 }, INLINE_FACE_EXIT);
      void fade.then(removed);
    });

    return () => {
      cancel();
      fade?.stop();
    };
  }, [present]);

  return (
    <motion.div
      ref={face}
      {...INLINE_FACE_FADE}
      className={cn(BOT_INLINE_ROOM, "relative mb-0 h-0")}
    >
      <motion.div
        data-inline-face=""
        style={{ opacity }}
        className={cn(BOT_INLINE_AVATAR, "absolute bottom-2 left-0")}
      >
        {avatar}
      </motion.div>
    </motion.div>
  );
}
