import { GLACIER_LAGOON } from "@/components/backdrop/scenes/lagoon";
import { LIGHTHOUSE_POINT } from "@/components/backdrop/scenes/lighthouse";
import type { BackdropScene } from "@/components/backdrop/scenes/kit";
import { RINGED_PLANET } from "@/components/backdrop/scenes/planet";
import { RIDGELINE_DUSK } from "@/components/backdrop/scenes/ridgeline";
import { NIGHT_SKYLINE } from "@/components/backdrop/scenes/skyline";
import { TERRACED_HILLS } from "@/components/backdrop/scenes/terraces";
import type { GlyphMode } from "@/lib/glyph/mode";

export const BACKDROP_SCENES: readonly [BackdropScene, ...BackdropScene[]] = [
  RIDGELINE_DUSK,
  GLACIER_LAGOON,
  LIGHTHOUSE_POINT,
  NIGHT_SKYLINE,
  TERRACED_HILLS,
  RINGED_PLANET,
];

export interface BackdropVariant {
  readonly id: string;
  readonly scene: BackdropScene;
  readonly mode: GlyphMode;
  readonly cellHeight: number;
}

const DITHER_SUFFIX = ".dither";

const DITHER_MODE: GlyphMode = { kind: "dither", matrix: "bayer8" };

const asciiVariant = (scene: BackdropScene): BackdropVariant => ({
  cellHeight: 12,
  id: scene.id,
  mode: { charset: scene.charset, kind: "glyph" },
  scene,
});

const ditherVariant = (scene: BackdropScene): BackdropVariant => ({
  cellHeight: 4,
  id: `${scene.id}${DITHER_SUFFIX}`,
  mode: DITHER_MODE,
  scene,
});

const FIRST_SCENE = BACKDROP_SCENES[0];

export const BACKDROP_VARIANTS: readonly [BackdropVariant, ...BackdropVariant[]] = [
  asciiVariant(FIRST_SCENE),
  ...BACKDROP_SCENES.slice(1).map(asciiVariant),
  ...BACKDROP_SCENES.map(ditherVariant),
];

export const BACKDROP_VARIANT_IDS: readonly [string, ...string[]] = [
  BACKDROP_VARIANTS[0].id,
  ...BACKDROP_VARIANTS.slice(1).map((variant) => variant.id),
];

export const backdropSceneOf = (variantId: string): string =>
  variantId.endsWith(DITHER_SUFFIX) ? variantId.slice(0, -DITHER_SUFFIX.length) : variantId;

export const getBackdropVariant = (id: string): BackdropVariant =>
  BACKDROP_VARIANTS.find((variant) => variant.id === id) ?? BACKDROP_VARIANTS[0];
