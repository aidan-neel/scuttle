import { AURORA } from "@/components/backdrop/fields/aurora";
import { CONTOURS } from "@/components/backdrop/fields/contours";
import { MESH_GLOW } from "@/components/backdrop/fields/glow";
import { HORIZON } from "@/components/backdrop/fields/horizon";
import type { DitherPreset } from "@/components/backdrop/fields/kit";
import { GLACIER_LAGOON } from "@/components/backdrop/scenes/lagoon";
import { LIGHTHOUSE_POINT } from "@/components/backdrop/scenes/lighthouse";
import type { BackdropScene } from "@/components/backdrop/scenes/kit";
import { RINGED_PLANET } from "@/components/backdrop/scenes/planet";
import { RIDGELINE_DUSK } from "@/components/backdrop/scenes/ridgeline";
import { NIGHT_SKYLINE } from "@/components/backdrop/scenes/skyline";
import { TERRACED_HILLS } from "@/components/backdrop/scenes/terraces";

export const BACKDROP_SCENES: readonly [BackdropScene, ...BackdropScene[]] = [
  RIDGELINE_DUSK,
  GLACIER_LAGOON,
  LIGHTHOUSE_POINT,
  NIGHT_SKYLINE,
  TERRACED_HILLS,
  RINGED_PLANET,
];

export const DITHER_PRESETS: readonly [DitherPreset, ...DitherPreset[]] = [
  HORIZON,
  AURORA,
  CONTOURS,
  MESH_GLOW,
];

export type BackdropVariant =
  | { readonly kind: "glyph"; readonly id: string; readonly scene: BackdropScene }
  | { readonly kind: "dither"; readonly id: string; readonly preset: DitherPreset };

const DITHER_SUFFIX = ".dither";

const glyphVariant = (scene: BackdropScene): BackdropVariant => ({
  id: scene.id,
  kind: "glyph",
  scene,
});

const ditherVariant = (preset: DitherPreset): BackdropVariant => ({
  id: `${preset.id}${DITHER_SUFFIX}`,
  kind: "dither",
  preset,
});

export const BACKDROP_VARIANTS: readonly [BackdropVariant, ...BackdropVariant[]] = [
  glyphVariant(BACKDROP_SCENES[0]),
  ...BACKDROP_SCENES.slice(1).map(glyphVariant),
  ...DITHER_PRESETS.map(ditherVariant),
];

export const BACKDROP_VARIANT_IDS: readonly [string, ...string[]] = [
  BACKDROP_VARIANTS[0].id,
  ...BACKDROP_VARIANTS.slice(1).map((variant) => variant.id),
];

export const backdropKindOf = (variantId: string): BackdropVariant["kind"] =>
  variantId.endsWith(DITHER_SUFFIX) ? "dither" : "glyph";

export const getBackdropVariant = (id: string): BackdropVariant =>
  BACKDROP_VARIANTS.find((variant) => variant.id === id) ?? BACKDROP_VARIANTS[0];
