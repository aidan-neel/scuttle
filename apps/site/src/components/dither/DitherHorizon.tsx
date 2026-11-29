import { useEffect, useRef, useState } from "react";

import { createCanvas2DRenderer } from "@/lib/dither/canvas2d";
import { parseHex } from "@/lib/dither/color";
import { fieldTime, HORIZON } from "@/lib/dither/horizon";
import { BLUE_NOISE_64 } from "@/lib/dither/matrices";
import { createWebGL2Renderer } from "@/lib/dither/webgl";
import type { HorizonRenderer } from "@/lib/dither/webgl";
import { throttle } from "@/lib/motion/clock";
import { useMotion } from "@/lib/motion/MotionProvider";
import type { HorizonPalette } from "@/lib/themes";

export type HorizonRendererPreference = "auto" | "canvas2d";

interface DitherHorizonProps {
  readonly palette: HorizonPalette;
  readonly renderer: HorizonRendererPreference;
  readonly className?: string;
}

const CANVAS_STYLE = "absolute top-0 left-0 block [image-rendering:pixelated]";

const createRenderer = (preference: HorizonRendererPreference) => {
  if (preference === "auto") {
    const canvas = document.createElement("canvas");
    const renderer = createWebGL2Renderer(canvas, BLUE_NOISE_64);
    if (renderer) {
      return { canvas, renderer };
    }
  }
  const canvas = document.createElement("canvas");
  const renderer = createCanvas2DRenderer(canvas, BLUE_NOISE_64);
  return renderer ? { canvas, renderer } : null;
};

export const DitherHorizon = ({ palette, renderer: preference, className }: DitherHorizonProps) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<HorizonRenderer | null>(null);
  const sizeRef = useRef({ columns: 0, rows: 0 });
  const timeRef = useRef(0);
  const [kind, setKind] = useState<HorizonRenderer["kind"] | "none">("none");
  const { clock, still } = useMotion();
  const paletteKey = palette.join(",");

  const draw = () => {
    const renderer = rendererRef.current;
    const { columns, rows } = sizeRef.current;
    if (!renderer || columns === 0 || rows === 0) {
      return;
    }
    renderer.draw({
      columns,
      revealInstant: clock.isStill(),
      rows,
      time: fieldTime(timeRef.current, clock.isStill()),
    });
  };
  const drawRef = useRef(draw);
  useEffect(() => {
    drawRef.current = draw;
  });

  useEffect(() => {
    const root = rootRef.current;
    if (!root) {
      return;
    }
    const created = createRenderer(preference);
    if (!created) {
      return;
    }
    const { canvas, renderer } = created;
    canvas.className = CANVAS_STYLE;
    canvas.setAttribute("aria-hidden", "true");
    root.append(canvas);
    rendererRef.current = renderer;
    renderer.setPalette(paletteKey.split(",").map(parseHex));
    setKind(renderer.kind);

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const snapped = Math.max(1, Math.round(HORIZON.cell * dpr)) / dpr;
      const { width, height } = root.getBoundingClientRect();
      const columns = Math.max(1, Math.ceil(width / snapped));
      const rows = Math.max(1, Math.ceil(height / snapped));
      if (sizeRef.current.columns === columns && sizeRef.current.rows === rows) {
        return;
      }
      sizeRef.current = { columns, rows };
      canvas.width = columns;
      canvas.height = rows;
      canvas.style.width = `${columns * snapped}px`;
      canvas.style.height = `${rows * snapped}px`;
      drawRef.current();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(root);

    const fps = renderer.kind === "webgl2" ? HORIZON.fps : HORIZON.fallbackFps;
    const unsubscribe = clock.subscribe(
      throttle(fps, (time) => {
        timeRef.current = time;
        drawRef.current();
      }),
    );

    return () => {
      unsubscribe();
      observer.disconnect();
      renderer.dispose();
      rendererRef.current = null;
      sizeRef.current = { columns: 0, rows: 0 };
      canvas.remove();
    };
    // The palette is applied by its own effect below; a new palette must not rebuild the context.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [clock, preference]);

  useEffect(() => {
    rendererRef.current?.setPalette(paletteKey.split(",").map(parseHex));
    drawRef.current();
  }, [paletteKey, still]);

  return (
    <div
      ref={rootRef}
      aria-hidden="true"
      data-renderer={kind}
      className={`pointer-events-none overflow-hidden ${className ?? ""}`}
      style={{ backgroundColor: palette[0] }}
    />
  );
};
