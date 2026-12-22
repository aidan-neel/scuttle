import { useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useSoftwareRenderer } from "@/lib/renderMode.ts";

const MIN_CHARS_PER_SECOND = 90;
const CATCHUP_PER_SECOND = 7;
const MAX_LAG_CHARS = 480;
const MAX_FRAME_SECONDS = 0.05;
const STREAM_PAINT_INTERVAL_MS = 33;

/**
 * Types streamed text in at a steady pace. When the stream ends with text still held back, it
 * keeps typing until it catches up instead of dropping the rest in at once.
 */
export function useSmoothedStream(content: string, streaming: boolean) {
  const reducedMotion = useReducedMotion() === true;
  const target = content.length;
  const targetRef = useRef(target);
  const positionRef = useRef(target);
  const lastPaintRef = useRef(0);
  const frameRef = useRef<number | null>(null);
  const lastTimeRef = useRef(0);
  const [shown, setShown] = useState(target);
  const [wasStreaming, setWasStreaming] = useState(streaming);
  const [catchingUp, setCatchingUp] = useState(false);

  if (wasStreaming !== streaming) {
    setWasStreaming(streaming);
    setCatchingUp(!streaming && shown < target);
  }

  const software = useSoftwareRenderer();
  const animate = (streaming || catchingUp) && !reducedMotion && !software;

  if (!animate && shown !== target) setShown(target);

  targetRef.current = target;

  useEffect(() => {
    if (!animate) {
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
      positionRef.current = targetRef.current;
      lastPaintRef.current = 0;
      setCatchingUp(false);
      return;
    }

    positionRef.current = Math.min(Math.max(positionRef.current, target - MAX_LAG_CHARS), target);
    if (positionRef.current >= target) {
      setCatchingUp(false);
      return;
    }

    if (frameRef.current !== null) return;

    lastTimeRef.current = performance.now();
    const tick = (now: number) => {
      const currentTarget = targetRef.current;
      const elapsed = Math.min((now - lastTimeRef.current) / 1000, MAX_FRAME_SECONDS);
      lastTimeRef.current = now;
      positionRef.current = Math.min(
        Math.max(positionRef.current, currentTarget - MAX_LAG_CHARS),
        currentTarget,
      );
      const backlog = currentTarget - positionRef.current;
      const velocity = Math.max(MIN_CHARS_PER_SECOND, backlog * CATCHUP_PER_SECOND);
      positionRef.current = Math.min(currentTarget, positionRef.current + velocity * elapsed);
      const done = positionRef.current >= currentTarget;
      if (done || now - lastPaintRef.current >= STREAM_PAINT_INTERVAL_MS) {
        lastPaintRef.current = now;
        setShown(Math.floor(positionRef.current));
      }
      if (!done) {
        frameRef.current = requestAnimationFrame(tick);
      } else {
        frameRef.current = null;
        setCatchingUp(false);
      }
    };
    frameRef.current = requestAnimationFrame(tick);
  }, [animate, target]);

  useEffect(
    () => () => {
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = null;
      }
    },
    [],
  );

  return {
    text: animate ? content.slice(0, Math.min(shown, target)) : content,
    typing: animate,
  };
}
