import { lazy, Suspense, useEffect, useState } from "react";
import {
  DITHER_PRESETS,
  getDitherPreset,
  pickRandomDitherPreset,
  rememberDitherPreset,
} from "@/components/dithercn/dither-presets";
import type { DitherPreset, DitherPresetId } from "@/components/dithercn/dither-presets";
import { useTheme } from "@/components/settings/preferences.ts";
import { usePrefersReducedMotion } from "@/lib/dither/motion";
import type { DitherShaderProps } from "@/lib/dither/shader";
import { cssColor } from "@/lib/dither/tokens";
import { isSoftwareRenderer } from "@/lib/renderMode";
import { cn } from "@/lib/utils";

export type DitherHorizonProps = Omit<DitherShaderProps, "field" | "uniforms" | "fallback"> & {
  readonly intensity?: number;
  readonly preset?: DitherPresetId;
};

const REVEAL_SECONDS = 1.6;

const LazyDitherShader = lazy(() =>
  import("@/lib/dither/shader").then((m) => ({ default: m.DitherShader })),
);

export function DitherHorizon({
  intensity = 0.72,
  preset,
  palette,
  matrix,
  cell,
  speed,
  fps = 30,
  animate = true,
  stillTime,
  className,
  style,
  "aria-hidden": ariaHidden = true,
  ...props
}: DitherHorizonProps) {
  const reducedMotion = usePrefersReducedMotion();
  const theme = useTheme();
  const software = isSoftwareRenderer();
  const [randomPreset] = useState<DitherPreset | null>(() =>
    preset ? null : pickRandomDitherPreset(),
  );
  const activePreset = preset ? getDitherPreset(preset) : (randomPreset ?? DITHER_PRESETS[0]);

  useEffect(() => {
    if (!preset) {
      rememberDitherPreset(activePreset.id);
    }
  }, [activePreset.id, preset]);

  const resolvedPalette = palette ?? theme.ditherPalette ?? activePreset.palette;
  const resolvedMatrix = matrix ?? activePreset.matrix;
  const resolvedCell = cell ?? activePreset.cell;
  const resolvedSpeed = speed ?? activePreset.speed;
  const effectiveAnimate = animate && !software;
  const isStatic = reducedMotion || !effectiveAnimate;
  const resolvedStillTime = stillTime ?? (isStatic ? activePreset.stillTime : 0);

  const accentCss = cssColor(resolvedPalette[2] ?? resolvedPalette[1] ?? resolvedPalette[0]);
  const glowStop = /^#[0-9a-fA-F]{6}$/.test(accentCss)
    ? `${accentCss}40`
    : `color-mix(in srgb, ${accentCss} 25%, transparent)`;
  const staticFallback = (
    <div
      {...props}
      aria-hidden={ariaHidden}
      data-preset={activePreset.id}
      className={cn("pointer-events-none relative overflow-hidden", className)}
      style={{
        background: `radial-gradient(ellipse 90% 60% at 50% 100%, ${glowStop}, ${cssColor(resolvedPalette[0])} 75%)`,
        ...style,
      }}
    />
  );

  if (software) {
    return staticFallback;
  }

  return (
    <Suspense fallback={staticFallback}>
      <LazyDitherShader
        {...props}
        aria-hidden={ariaHidden}
        className={className}
        style={style}
        data-preset={activePreset.id}
        field={activePreset.field}
        palette={resolvedPalette}
        matrix={resolvedMatrix}
        cell={resolvedCell}
        speed={resolvedSpeed}
        fps={fps}
        animate={effectiveAnimate}
        stillTime={resolvedStillTime}
        uniforms={{
          horizonIntensity: intensity,
          revealDuration: REVEAL_SECONDS * Math.max(resolvedSpeed, 0.01),
          revealInstant: isStatic ? 1 : 0,
        }}
        fallback={
          <div
            className="absolute inset-0"
            style={{ backgroundColor: cssColor(resolvedPalette[0]) }}
          />
        }
      />
    </Suspense>
  );
}
