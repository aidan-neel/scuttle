import { cornerField } from "@/components/backdrop/cornerField";
import { type DitherPattern, PATTERNS, RANDOM_PATTERNS } from "@/components/backdrop/patterns";
import { drawFromBag, type ShuffleBag } from "./shuffle";
import { useShufflePick } from "./useShufflePick";
import { usePreferences, useTheme } from "@/components/settings/preferences.ts";
import { DitherShader } from "@/lib/dither/shader";

const FADE_COLOR = `
vec4 colorField(vec2 uv, vec2 res, float t) {
  vec2 edge = uv.y < 0.5 ? uv : 1.0 - uv;
  float shift = 0.5 + 0.5 * sin(edge.x * 8.0 + edge.y * 6.0 - t * 0.52359878 + uv.y * 2.6);
  return paletteColor(shift);
}
`;

/** An eased falloff: the glow thins out without the visible rim a straight ramp ends on. */
const GLOW_STOPS = [
  [15, 0],
  [10.5, 20],
  [5.5, 42],
  [2, 66],
  [0.5, 86],
  [0, 100],
] as const;

const cornerGlow = (tint: string) =>
  ["0% 100%", "100% 0%"]
    .map(
      (corner) =>
        `radial-gradient(ellipse 72% 78% at ${corner}, ${GLOW_STOPS.map(([strength, at]) => `color-mix(in srgb, ${tint} ${strength}%, transparent) ${at}%`).join(", ")})`,
    )
    .join(", ");

export function DitherBackdrop({ preview = false }: { readonly preview?: boolean }) {
  const { ditherPattern } = usePreferences();
  return ditherPattern === "random" ? (
    <RandomBackdrop preview={preview} />
  ) : (
    <PatternBackdrop pattern={ditherPattern} preview={preview} />
  );
}

const drawPattern = (bag: ShuffleBag, random: () => number) =>
  drawFromBag(bag, RANDOM_PATTERNS, random);

function RandomBackdrop({ preview }: { readonly preview: boolean }) {
  const { id } = useShufflePick("scuttle.dither.bag.v1", drawPattern, preview);
  const pattern = RANDOM_PATTERNS.find((entry) => entry === id) ?? RANDOM_PATTERNS[0];
  return <PatternBackdrop pattern={pattern} preview={preview} blendFade />;
}

function PatternBackdrop({
  pattern: ditherPattern,
  preview,
  blendFade = false,
}: {
  readonly pattern: DitherPattern;
  readonly preview: boolean;
  readonly blendFade?: boolean;
}) {
  const { ditherPalette, appearance } = useTheme();
  const ink = ditherPalette.at(-1) ?? ditherPalette[1];
  const color = PATTERNS[ditherPattern][appearance];
  const tint = `color-mix(in srgb, ${ink}, ${color} 64%)`;
  const indigo = appearance === "dark" ? "#7367dc" : "#7062b8";
  const fade = ditherPattern === "fade";

  return (
    <>
      <DitherShader
        className="absolute inset-0 opacity-18"
        data-backdrop={ditherPattern}
        data-backdrop-mode="dither"
        field={cornerField(ditherPattern, preview, blendFade)}
        {...(fade
          ? { colorField: FADE_COLOR, palette: [ditherPalette[0], tint, indigo] }
          : { palette: [ditherPalette[0], tint] })}
        matrix="bayer8"
        cell={2}
        fps={24}
        fallback={null}
      />
      <div aria-hidden className="absolute inset-0" style={{ backgroundImage: cornerGlow(tint) }} />
    </>
  );
}
