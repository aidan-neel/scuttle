import type { WatchingFace } from "@/lib/crew";
import { eyesFacing, gazeTowards } from "@/lib/gaze";

const FRAME_MS = 1000 / 60;
const LONGEST_STEP = 2.5;
const PULL = 0.06;
const DRAG = 0.27;
const SETTLED = 0.0005;
const BLINK_MS = 160;

const untilNextBlink = () => 2800 + Math.random() * 3600;

/** Turns the eye rects in `eyes` after the pointer and blinks now and then. Returns the clean-up. */
export function watchPointer(eyes: SVGGElement, { shape, rest, limits }: WatchingFace) {
  const face = { ...rest, velocityX: 0, velocityY: 0 };
  let target = rest;
  let frame = 0;
  let previous = 0;
  let blinkStart = Number.NEGATIVE_INFINITY;

  const tick = (now: number) => {
    const step = Math.min(LONGEST_STEP, (now - previous) / FRAME_MS);
    previous = now;
    face.velocityX += ((target.x - face.x) * PULL - face.velocityX * DRAG) * step;
    face.velocityY += ((target.y - face.y) * PULL - face.velocityY * DRAG) * step;
    face.x += face.velocityX * step;
    face.y += face.velocityY * step;

    const blink = (now - blinkStart) / BLINK_MS;
    const blinking = blink < 1;
    const openness = blinking ? 1 - 0.9 * Math.sin(Math.max(0, blink) * Math.PI) : 1;
    drawEyes(eyes, eyesFacing(face, shape, openness));

    const moving =
      Math.hypot(face.velocityX, face.velocityY) > SETTLED ||
      Math.hypot(target.x - face.x, target.y - face.y) > SETTLED;
    frame = moving || blinking ? requestAnimationFrame(tick) : 0;
  };

  const wake = () => {
    if (frame !== 0) return;
    previous = performance.now();
    frame = requestAnimationFrame(tick);
  };

  const look = (event: PointerEvent) => {
    const box = eyes.ownerSVGElement?.getBoundingClientRect();
    if (!box) return;
    const offset = {
      x: event.clientX - (box.left + box.width / 2),
      y: event.clientY - (box.top + box.height / 2),
    };
    target = gazeTowards(offset, limits);
    wake();
  };
  const lookBack = () => {
    target = rest;
    wake();
  };
  const blink = () => {
    blinkStart = performance.now();
    blinkTimer = window.setTimeout(blink, untilNextBlink());
    wake();
  };
  let blinkTimer = window.setTimeout(blink, untilNextBlink());

  window.addEventListener("pointermove", look, { passive: true });
  document.documentElement.addEventListener("pointerleave", lookBack);
  return () => {
    cancelAnimationFrame(frame);
    window.clearTimeout(blinkTimer);
    window.removeEventListener("pointermove", look);
    document.documentElement.removeEventListener("pointerleave", lookBack);
  };
}

function drawEyes(eyes: SVGGElement, rects: ReturnType<typeof eyesFacing>) {
  for (const [index, rect] of rects.entries()) {
    const eye = eyes.children[index];
    for (const [name, value] of Object.entries(rect)) eye?.setAttribute(name, value.toFixed(2));
  }
}
