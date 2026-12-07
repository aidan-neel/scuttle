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

export const BACKDROP_SCENE_IDS: readonly [string, ...string[]] = [
  BACKDROP_SCENES[0].id,
  ...BACKDROP_SCENES.slice(1).map((scene) => scene.id),
];

export const getBackdropScene = (id: string): BackdropScene =>
  BACKDROP_SCENES.find((scene) => scene.id === id) ?? BACKDROP_SCENES[0];
