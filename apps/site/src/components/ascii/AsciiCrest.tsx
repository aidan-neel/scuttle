import { useEffect, useRef } from "react";

import { BRAILLE_DOT_BITS } from "@/lib/ascii/glyphs";
import { fieldTime, HORIZON, revealProgress, SWELLS, swellY } from "@/lib/dither/horizon";
import { throttle } from "@/lib/motion/clock";
import { useMotion } from "@/lib/motion/MotionProvider";
import type { ThemeId } from "@/lib/themes";

const CELL_WIDTH = 6;
const CELL_HEIGHT = 12;
const DOT = 1.5;
const BAND = 14;

const hash = (a: number, b: number) => {
  const value = Math.sin(a * 91.7 + b * 47.3) * 24_634.6345;
  return value - Math.floor(value);
};

export const crestDots = (
  width: number,
  height: number,
  t: number,
  instant: boolean,
): readonly (readonly [number, number])[] => {
  const crest = SWELLS[2];
  const aspect = width / Math.max(height, 1);
  const dots: [number, number][] = [];
  const twinkle = Math.floor(t * 9);
  for (let column = 0; column * CELL_WIDTH < width; column += 1) {
    for (let side = 0; side < 2; side += 1) {
      const x = column * CELL_WIDTH + side * (CELL_WIDTH / 2) + 1;
      const u = x / width;
      const v = swellY(crest, (u - 0.5) * aspect, t);
      const crestY = (1 - v) * height;
      const visible = revealProgress(t, instant, Math.min(0.44, v * 0.44));
      const spread = 0.35 + 0.65 * Math.exp(-((u - 0.5) ** 2) * 5);
      const top = Math.floor((crestY - BAND) / CELL_HEIGHT);
      const bottom = Math.ceil((crestY + BAND) / CELL_HEIGHT);
      for (let row = top; row <= bottom; row += 1) {
        for (const [dotRow] of BRAILLE_DOT_BITS.entries()) {
          const y = row * CELL_HEIGHT + dotRow * (CELL_HEIGHT / 4) + 1.5;
          const distance = Math.abs(y - crestY);
          const density = Math.exp(-distance / 5) * spread * visible;
          if (hash(column * 2 + side + twinkle * 0.013, row * 4 + dotRow) < density) {
            dots.push([x, y]);
          }
        }
      }
    }
  }
  return dots;
};

interface AsciiCrestProps {
  readonly theme: ThemeId;
}

export const AsciiCrest = ({ theme }: AsciiCrestProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const colorRef = useRef("#6f8ff0");
  const redrawRef = useRef<() => void>(() => undefined);
  const { clock } = useMotion();

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) {
      return;
    }
    let time = 0;
    let size = { dpr: 1, height: 0, width: 0 };
    const draw = () => {
      const { width, height, dpr } = size;
      if (width === 0 || height === 0) {
        return;
      }
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, width, height);
      context.fillStyle = colorRef.current;
      const still = clock.isStill();
      for (const [x, y] of crestDots(width, height, fieldTime(time, still), still)) {
        context.fillRect(x, y, DOT, DOT);
      }
    };
    redrawRef.current = draw;
    const resize = () => {
      const { width, height } = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      size = { dpr, height, width };
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      draw();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    const unsubscribe = clock.subscribe(
      throttle(HORIZON.fps, (next) => {
        time = next;
        draw();
      }),
    );
    return () => {
      unsubscribe();
      observer.disconnect();
    };
  }, [clock]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas) {
      colorRef.current = getComputedStyle(canvas).color;
      redrawRef.current();
    }
  }, [theme]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full text-input opacity-30"
    />
  );
};
