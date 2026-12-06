import { calmUniforms, HOME_CALM, INK_DENSITY } from "@/components/backdrop/fields/kit";
import type { DitherPreset } from "@/components/backdrop/fields/kit";
import { useTheme } from "@/components/settings/preferences.ts";
import { DitherShader } from "@/lib/dither/shader";

const STILL_STEPS = 16;
const STILL_STEP_SECONDS = 3;

export const presetStillTime = (preset: DitherPreset, seed: number): number =>
  preset.stillTime + (Math.abs(Math.trunc(seed)) % STILL_STEPS) * STILL_STEP_SECONDS;

export function DitherBackdrop({
  preset,
  seed,
  className,
}: {
  readonly preset: DitherPreset;
  readonly seed: number;
  readonly className?: string;
}) {
  const { appearance } = useTheme();

  return (
    <DitherShader
      className={className}
      data-backdrop={`${preset.id}.dither`}
      data-backdrop-mode="dither"
      field={preset.field}
      {...(preset.colorField === undefined ? {} : { colorField: preset.colorField })}
      palette={preset.inks[appearance]}
      matrix={preset.matrix}
      cell={preset.cell}
      uniforms={{
        ...preset.uniforms,
        ...calmUniforms(HOME_CALM, preset.cell, INK_DENSITY[appearance]),
      }}
      animate={false}
      stillTime={presetStillTime(preset, seed)}
      fallback={null}
    />
  );
}
