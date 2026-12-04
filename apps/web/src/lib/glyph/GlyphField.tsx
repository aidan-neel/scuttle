import { useEffect, useRef, useState } from "react";
import type { ComponentProps, ReactNode } from "react";
import { resolveColor, subscribeToTheme } from "@/lib/dither/color";
import { useFrameLoop } from "@/lib/dither/motion";
import type { FrameLoopState } from "@/lib/dither/motion";
import type { DitherColor } from "@/lib/dither/tokens";
import { getThresholdMap } from "@/lib/dither/matrices";
import { drawGlyphAtlas, glyphCount } from "@/lib/glyph/atlas";
import type { CellSize } from "@/lib/glyph/atlas";
import { modeCellSize } from "@/lib/glyph/mode";
import type { GlyphMode } from "@/lib/glyph/mode";
import { NO_SCRIM, pickGlyphInk } from "@/lib/glyph/palette";
import type { GlyphPalette, GlyphScrim } from "@/lib/glyph/palette";
import { createGlyphRenderer } from "@/lib/glyph/program";
import type { GlyphRenderer } from "@/lib/glyph/program";
import { cn } from "@/lib/utils";

export type GlyphFieldState = "fallback" | FrameLoopState;

export interface GlyphFieldProps extends Omit<ComponentProps<"div">, "children"> {
  readonly field: string;
  readonly mode: GlyphMode;
  readonly palette: GlyphPalette;
  readonly surface?: DitherColor;
  readonly scrim?: GlyphScrim;
  readonly seed: number;
  readonly cellHeight?: number;
  readonly speed?: number;
  readonly fps?: number;
  readonly animate?: boolean;
  readonly stillTime?: number;
  readonly fallback?: ReactNode;
}

interface Grid {
  readonly columns: number;
  readonly rows: number;
  readonly cell: CellSize;
}

const EMPTY_GRID: Grid = { cell: { height: 0, width: 0 }, columns: 0, rows: 0 };

const CANVAS_CLASS =
  "absolute top-0 left-0 block transition-opacity duration-700 ease-out group-data-[state=fallback]/glyph:opacity-0 motion-reduce:transition-none";

export function GlyphField({
  field,
  mode,
  palette,
  surface = "var(--color-canvas)",
  scrim = NO_SCRIM,
  seed,
  cellHeight = 12,
  speed = 1,
  fps = 24,
  animate = true,
  stillTime = 0,
  fallback,
  className,
  "aria-hidden": ariaHidden = true,
  ...props
}: GlyphFieldProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<GlyphRenderer | null>(null);
  const gridRef = useRef<Grid>(EMPTY_GRID);
  const timeRef = useRef(stillTime);
  const [hasFrame, setHasFrame] = useState(false);
  const hasFrameRef = useRef(false);
  const markFrame = (drawn: boolean) => {
    if (hasFrameRef.current !== drawn) {
      hasFrameRef.current = drawn;
      setHasFrame(drawn);
    }
  };
  const paletteRef = useRef({ palette, scrim, surface });
  useEffect(() => {
    paletteRef.current = { palette, scrim, surface };
  });
  const paletteKey = JSON.stringify({ palette, scrim, surface });

  const draw = () => {
    const renderer = rendererRef.current;
    const { columns, rows, cell } = gridRef.current;
    if (!renderer || columns === 0 || rows === 0) {
      return;
    }

    renderer.draw({
      cellHeight: cell.height,
      cellWidth: cell.width,
      columns,
      rows,
      seed,
      time: timeRef.current,
    });
    markFrame(true);
  };
  const drawRef = useRef(draw);
  useEffect(() => {
    drawRef.current = draw;
  });

  const loopState = useFrameLoop(
    (time, delta) => {
      timeRef.current = delta > 0 ? timeRef.current + delta * speed : time;
      drawRef.current();
    },
    { enabled: animate, fps, stillTime, target: rootRef },
  );

  useEffect(() => {
    const root = rootRef.current;
    if (!root) {
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.className = CANVAS_CLASS;
    const gl = canvas.getContext("webgl", {
      alpha: true,
      antialias: false,
      depth: false,
      powerPreference: "low-power",
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
      stencil: false,
    });
    if (!gl) {
      return;
    }
    const renderer = createGlyphRenderer(gl, field, mode);
    if (!renderer) {
      return;
    }
    if (mode.kind === "dither") {
      renderer.setMatrix(getThresholdMap(mode.matrix));
    }
    root.append(canvas);
    rendererRef.current = renderer;

    const applyPalette = () => {
      const current = paletteRef.current;
      const ink = pickGlyphInk(current.palette, resolveColor(current.surface, root));
      const colors = [...ink.ramp, ink.accent].map((color) => resolveColor(color, root));
      renderer.setPalette(colors, ink);
    };

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cell = modeCellSize(mode, cellHeight, dpr);
      const style = getComputedStyle(root);
      const width = (Number.parseFloat(style.width) || root.offsetWidth) * dpr;
      const height = (Number.parseFloat(style.height) || root.offsetHeight) * dpr;
      const columns = Math.max(1, Math.ceil(width / cell.width));
      const rows = Math.max(1, Math.ceil(height / cell.height));
      const { scrim: area } = paletteRef.current;
      renderer.setScrim({ ...area, height: area.height * dpr, width: area.width * dpr });
      const previous = gridRef.current;
      if (
        previous.columns === columns &&
        previous.rows === rows &&
        previous.cell.height === cell.height
      ) {
        return;
      }

      if (mode.kind === "glyph" && previous.cell.height !== cell.height) {
        renderer.setAtlas(drawGlyphAtlas(mode.charset, cell), glyphCount(mode.charset));
      }
      gridRef.current = { cell, columns, rows };
      canvas.width = columns * cell.width;
      canvas.height = rows * cell.height;
      canvas.style.width = `${canvas.width / dpr}px`;
      canvas.style.height = `${canvas.height / dpr}px`;
      drawRef.current();
    };

    const onThemeChange = () => {
      applyPalette();
      drawRef.current();
    };

    applyPalette();
    resize();
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(root);
    const unsubscribe = subscribeToTheme(onThemeChange);

    return () => {
      resizeObserver.disconnect();
      unsubscribe();
      renderer.dispose();
      rendererRef.current = null;
      gridRef.current = EMPTY_GRID;
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      canvas.remove();
      markFrame(false);
    };
  }, [field, mode, cellHeight, paletteKey]);

  const state: GlyphFieldState = hasFrame ? loopState : "fallback";

  return (
    <div
      ref={rootRef}
      aria-hidden={ariaHidden}
      data-state={state}
      className={cn("group/glyph pointer-events-none relative overflow-hidden", className)}
      {...props}
    >
      {!hasFrame && fallback}
    </div>
  );
}
