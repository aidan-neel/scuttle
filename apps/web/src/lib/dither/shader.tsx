"use client";

import { useEffect, useRef, useState } from "react";
import type { ComponentProps, ReactNode, RefObject } from "react";

import { readDitherCell, resolveColor, subscribeToTheme } from "@/lib/dither/color";
import { createRenderer, uniformSpecs, type DitherUniforms, type Renderer } from "./renderer";
import { getThresholdMap } from "@/lib/dither/matrices";
import type { DitherMatrix } from "@/lib/dither/matrices";
import { useFrameLoop, usePrefersReducedMotion } from "@/lib/dither/motion";
import { cssColor, DEFAULT_PALETTE } from "@/lib/dither/tokens";
import type { DitherPalette } from "@/lib/dither/tokens";
import { cn } from "@/lib/utils";

export type { DitherUniforms, ShaderUniformValue } from "./renderer";
export type DitherShaderState = "fallback" | "running" | "paused" | "static";

/**
 * Browsers cap live WebGL contexts (Chrome drops the oldest past 16), so
 * every DitherShader on the page shares a budget. A shader holds a context
 * only while it is near the viewport. Past the budget, a shader coming on
 * screen takes the context of one just outside the viewport, seen least
 * recently first. It never takes one from a shader still on screen, so
 * scrolling doesn't flip visible shaders between canvas and fallback;
 * it waits instead, and gets the next context freed.
 */
export const MAX_LIVE_CONTEXTS = 8;

interface ContextSlot {
  near: boolean;
  onScreen: boolean;
  lastSeen: number;
  active: boolean;
  readonly setActive: (active: boolean) => void;
}

const slots = new Set<ContextSlot>();

const activate = (slot: ContextSlot, active: boolean) => {
  slot.active = active;
  slot.setActive(active);
};

const leastRecent = (candidates: Iterable<ContextSlot>) => {
  let oldest: ContextSlot | null = null;
  for (const slot of candidates) {
    if (!oldest || slot.lastSeen < oldest.lastSeen) {
      oldest = slot;
    }
  }
  return oldest;
};

const requestContext = (slot: ContextSlot) => {
  if (slot.active) {
    return;
  }
  const live = [...slots].filter((other) => other.active);
  if (live.length >= MAX_LIVE_CONTEXTS) {
    const offscreen = live.filter((other) => !other.onScreen);
    const victim = slot.onScreen ? leastRecent(offscreen) : null;
    if (!victim) {
      return;
    }
    activate(victim, false);
  }
  activate(slot, true);
};

const releaseContext = (slot: ContextSlot) => {
  if (!slot.active) {
    return;
  }
  activate(slot, false);
  // A freed context goes to the shader that waited longest, on screen first.
  const waiting = [...slots].filter((other) => other.near && !other.active);
  const onScreen = waiting.filter((other) => other.onScreen);
  const next = leastRecent(onScreen.length > 0 ? onScreen : waiting);
  if (next) {
    activate(next, true);
  }
};

const hasOnScreenWaiter = () =>
  [...slots].some((other) => other.onScreen && other.near && !other.active);

/** Holds a slot in the shared context budget while `ref` is near the viewport. */
const useContextSlot = (ref: RefObject<Element | null>): boolean => {
  const [active, setActive] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    const slot: ContextSlot = {
      active: false,
      lastSeen: 0,
      near: false,
      onScreen: false,
      setActive,
    };
    slots.add(slot);
    const nearObserver = new IntersectionObserver(
      ([entry]) => {
        slot.near = entry?.isIntersecting ?? false;
        if (slot.near) {
          slot.lastSeen = performance.now();
          requestContext(slot);
        } else {
          releaseContext(slot);
        }
      },
      { rootMargin: "200px" },
    );
    // Coming on screen can take a context from one that is only nearby, and
    // leaving the screen hands it to an on-screen shader that is waiting.
    const screenObserver = new IntersectionObserver(([entry]) => {
      slot.onScreen = entry?.isIntersecting ?? false;
      if (slot.onScreen && slot.near) {
        slot.lastSeen = performance.now();
        requestContext(slot);
      } else if (!slot.onScreen && slot.active && hasOnScreenWaiter()) {
        releaseContext(slot);
      }
    });
    nearObserver.observe(el);
    screenObserver.observe(el);
    return () => {
      nearObserver.disconnect();
      screenObserver.disconnect();
      // Leave the set first, so the freed context goes to someone else.
      slots.delete(slot);
      releaseContext(slot);
    };
  }, [ref]);

  return active;
};

export interface DitherShaderProps extends Omit<ComponentProps<"div">, "children"> {
  /**
   * GLSL that defines `float field(vec2 uv, vec2 res, float t)`, returning
   * the tone in [0, 1] for one cell: 0 is paper, 1 is ink. `uv` is the
   * cell centre in [0, 1] with y pointing up, `res` the size in cells, `t`
   * the time in seconds (scaled by `speed`). May define helpers too.
   */
  field: string;
  /**
   * GLSL that defines `colorField(vec2 uv, vec2 res, float t)`, returning
   * the ink colour for one cell as `vec3` or `vec4` RGB(A) in [0, 1], with
   * the same arguments as `field`. Set it when colour should vary on its
   * own: a rainbow, a hue per shape. The field's tone still decides where
   * the dots go, and each dot takes this colour; cells without a dot are
   * paper (`palette[0]`). `spectrum(h)` and `paletteColor(x)` help.
   */
  colorField?: string;
  /**
   * Extra uniforms, declared for you by name: numbers become `float`,
   * tuples `vec2` to `vec4`. Names must not start with `u_`.
   */
  uniforms?: DitherUniforms;
  /** Threshold matrix. Default `"bayer4"`. */
  matrix?: DitherMatrix;
  /** Tones the field snaps to before dithering, 2 to 256. Default: every tone the matrix can draw. */
  levels?: number;
  /** Cell size in CSS pixels. Default: `--dither-cell`, or 3. */
  cell?: number;
  /**
   * Colours from paper (tone 0) to ink (tone 1). Default
   * `["--dither-paper", "--dither-ink"]`. With `colorField`, the first is
   * the paper and the rest are what `paletteColor` reads.
   */
  palette?: DitherPalette;
  /** Time multiplier. Default 1. */
  speed?: number;
  /**
   * `false` stops the motion. A shader that never moved draws `stillTime`;
   * one that was moving holds its current frame. Default `true`.
   */
  animate?: boolean;
  /** Frame rate cap. Default 30. */
  fps?: number;
  /** The moment shown when motion is off or reduced, in field seconds. Default 0. */
  stillTime?: number;
  /**
   * Painted until the first WebGL frame, while the shader is far offscreen,
   * and whenever WebGL is unavailable. Default: flat paper.
   */
  fallback?: ReactNode;
}

const NO_UNIFORMS: DitherUniforms = {};

const clampLevels = (levels: number) => Math.min(256, Math.max(2, Math.round(levels)));

const CANVAS_CLASS =
  "absolute top-0 left-0 block opacity-100 transition-opacity duration-700 ease-out [image-rendering:pixelated] group-data-[state=fallback]/dither:opacity-0 group-data-[state=fallback]/dither:duration-0 motion-reduce:transition-none";

/**
 * A dithered full-bleed canvas driven by a GLSL `field`. Renders one pixel
 * per dither cell, scaled up with crisp edges. Pauses offscreen, in hidden
 * tabs and in unfocused windows, holds a still frame under reduced motion,
 * follows the theme, and shows `fallback` without WebGL or while far
 * offscreen. `data-state` reports `fallback`, `running`, `paused` or
 * `static`.
 */
export const DitherShader = ({
  field,
  colorField,
  uniforms = NO_UNIFORMS,
  matrix = "bayer4",
  levels,
  cell,
  palette = DEFAULT_PALETTE,
  speed = 1,
  animate = true,
  fps = 30,
  stillTime = 0,
  fallback,
  className,
  "aria-hidden": ariaHidden = true,
  ref,
  ...props
}: DitherShaderProps) => {
  const rootRef = useRef<HTMLDivElement>(null);
  // The root is ours and the caller's: keep both refs pointing at it.
  const setRoot = (node: HTMLDivElement | null) => {
    rootRef.current = node;
    if (typeof ref === "function") {
      return ref(node);
    }
    if (ref) {
      ref.current = node;
    }
  };
  const rendererRef = useRef<Renderer | null>(null);
  const sizeRef = useRef({ columns: 0, rows: 0 });
  const timeRef = useRef(stillTime);
  const [hasFrame, setHasFrame] = useState(false);
  const hasFrameRef = useRef(false);
  const hasContext = useContextSlot(rootRef);

  const map = getThresholdMap(matrix);
  const resolvedLevels = clampLevels(levels ?? map.steps + 1);
  const paletteKey = palette.join("|");
  const specs = uniformSpecs(uniforms);
  const specKey = specs.map(({ name, size }) => `${name}:${size}`).join(",");

  const markFrame = (drawn: boolean) => {
    if (hasFrameRef.current !== drawn) {
      hasFrameRef.current = drawn;
      setHasFrame(drawn);
    }
  };

  // Everything a draw reads, kept current without restarting effects.
  const live = useRef({
    levels: resolvedLevels,
    map,
    paletteKey,
    speed,
    uniforms,
  });
  const drawRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    live.current = { levels: resolvedLevels, map, paletteKey, speed, uniforms };
    drawRef.current = () => {
      const renderer = rendererRef.current;
      const { columns, rows } = sizeRef.current;
      if (!renderer || columns === 0 || rows === 0) {
        return;
      }
      renderer.draw({
        columns,
        levels: live.current.levels,
        rows,
        time: timeRef.current,
        uniforms: live.current.uniforms,
      });
      markFrame(true);
    };
  });

  // Once motion has run, turning `animate` off holds the frame on screen
  // instead of jumping to `stillTime`. A new `stillTime` still applies, and
  // reduced motion always shows it.
  const reducedMotion = usePrefersReducedMotion();
  const hasRunRef = useRef(false);
  useEffect(() => {
    hasRunRef.current = false;
  }, [stillTime]);

  const loopState = useFrameLoop(
    (time, delta) => {
      if (delta > 0) {
        // Accumulate so a change of `speed` never jumps the motion.
        timeRef.current += delta * live.current.speed;
        hasRunRef.current = true;
      } else if (reducedMotion || !hasRunRef.current) {
        timeRef.current = time;
      }
      drawRef.current?.();
    },
    { enabled: animate, fps, stillTime, target: rootRef },
  );

  // Context, program, size and theme. A fresh canvas per context, so a
  // released context never has to be restored.
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !hasContext) {
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.className = CANVAS_CLASS;
    const gl = canvas.getContext("webgl", {
      alpha: true,
      antialias: false,
      depth: false,
      failIfMajorPerformanceCaveat: true,
      powerPreference: "low-power",
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
      stencil: false,
    });
    if (!gl) {
      return;
    }
    root.append(canvas);

    const resolvePalette = () =>
      live.current.paletteKey.split("|").map((color) => resolveColor(color, root));

    const build = () => {
      rendererRef.current?.dispose();
      const renderer = createRenderer(gl, { colorField, field, specs });
      rendererRef.current = renderer;
      renderer?.setMatrix(live.current.map);
      renderer?.setPalette(resolvePalette());
    };

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const cssCell = cell ?? readDitherCell(root);
      // Whole device pixels per cell, so every cell is the same size.
      const deviceCell = Math.max(1, Math.round(cssCell * dpr));
      const snapped = deviceCell / dpr;
      // Layout size, not the painted box, so a scaled parent (a zoom-in
      // animation, a thumbnail) doesn't shrink the grid. The computed size
      // keeps fractions that offsetWidth rounds away, so the last column
      // still reaches the edge of a 300.4px box.
      const style = getComputedStyle(root);
      const width = Number.parseFloat(style.width) || root.offsetWidth;
      const height = Number.parseFloat(style.height) || root.offsetHeight;
      const columns = Math.max(1, Math.ceil(width / snapped));
      const rows = Math.max(1, Math.ceil(height / snapped));
      const cssWidth = `${columns * snapped}px`;
      const cssHeight = `${rows * snapped}px`;
      const bufferChanged = canvas.width !== columns || canvas.height !== rows;
      if (
        !bufferChanged &&
        canvas.style.width === cssWidth &&
        canvas.style.height === cssHeight &&
        sizeRef.current.columns === columns &&
        sizeRef.current.rows === rows
      ) {
        return;
      }
      sizeRef.current = { columns, rows };
      if (bufferChanged) {
        canvas.width = columns;
        canvas.height = rows;
      }
      canvas.style.width = cssWidth;
      canvas.style.height = cssHeight;
      drawRef.current?.();
    };

    const onThemeChange = () => {
      rendererRef.current?.setPalette(resolvePalette());
      drawRef.current?.();
    };
    const onContextLost = (event: Event) => {
      event.preventDefault();
      rendererRef.current = null;
      markFrame(false);
    };
    const onContextRestored = () => {
      build();
      drawRef.current?.();
    };

    build();
    resize();
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(root);
    const unsubscribe = subscribeToTheme(onThemeChange);
    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);

    return () => {
      resizeObserver.disconnect();
      unsubscribe();
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      rendererRef.current?.dispose();
      rendererRef.current = null;
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      canvas.remove();
      markFrame(false);
    };
    // `specs` is described by `specKey`; a new `cell` re-measures.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [field, colorField, specKey, cell, hasContext]);

  useEffect(() => {
    rendererRef.current?.setMatrix(map);
  }, [map]);

  useEffect(() => {
    const root = rootRef.current;
    if (root) {
      rendererRef.current?.setPalette(
        paletteKey.split("|").map((color) => resolveColor(color, root)),
      );
    }
  }, [paletteKey]);

  // Props changed while nothing is animating: redraw the held frame.
  useEffect(() => {
    if (loopState !== "running") {
      drawRef.current?.();
    }
  }, [loopState, palette, matrix, levels, cell, speed, stillTime, field, uniforms]);

  const state: DitherShaderState = hasFrame ? loopState : "fallback";

  return (
    <div
      ref={setRoot}
      aria-hidden={ariaHidden}
      data-state={state}
      className={cn("group/dither pointer-events-none relative overflow-hidden", className)}
      {...props}
    >
      <div
        data-dither-fallback
        className="absolute inset-0 opacity-0 transition-opacity delay-700 duration-0 group-data-[state=fallback]/dither:opacity-100 group-data-[state=fallback]/dither:delay-0"
      >
        {fallback ?? (
          <div className="absolute inset-0" style={{ backgroundColor: cssColor(palette[0]) }} />
        )}
      </div>
    </div>
  );
};
