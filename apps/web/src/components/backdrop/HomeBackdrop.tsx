import { useEffect, useState } from "react";
import { BACKDROP_SCENE_IDS, getBackdropScene } from "@/components/backdrop/catalog";
import {
  BACKDROP_EDGE_FEATHER,
  BACKDROP_TOP_FEATHER,
  COMPOSER_SCRIM,
  GLYPH_BACKDROP_STRENGTH,
} from "@/components/backdrop/blend";
import { DitherBackdrop } from "@/components/backdrop/DitherBackdrop";
import type { BackdropScene } from "@/components/backdrop/scenes/kit";
import { drawFromBag, parseBag, unitRandom } from "@/components/backdrop/shuffle";
import type { ShuffleBag } from "@/components/backdrop/shuffle";
import { useBackdropStyle } from "@/components/settings/preferences.ts";
import { GlyphField } from "@/lib/glyph/GlyphField";

const BAG_KEY = "scuttle.backdrop.bag.v2";

const FULL_BLEED = "absolute inset-y-0 left-1/2 w-screen -translate-x-1/2";

const randomSeed = (random: () => number): number => Math.floor(unitRandom(random) * 997);

export interface GlyphPick {
  readonly scene: BackdropScene;
  readonly seed: number;
  readonly bag: ShuffleBag;
}

export const pickGlyphScene = (bag: ShuffleBag, random: () => number): GlyphPick => {
  const draw = drawFromBag(bag, BACKDROP_SCENE_IDS, random);

  return { bag: draw.bag, scene: getBackdropScene(draw.id), seed: randomSeed(random) };
};

const sessionStore = (): Storage | null => {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
};

function GlyphBackdrop() {
  const [pick] = useState(() =>
    pickGlyphScene(parseBag(sessionStore()?.getItem(BAG_KEY) ?? null), Math.random),
  );

  useEffect(() => {
    try {
      sessionStore()?.setItem(BAG_KEY, JSON.stringify(pick.bag));
    } catch {
      // Storage can be full or blocked; the next view simply reshuffles.
    }
  }, [pick]);

  const { scene, seed } = pick;

  return (
    <div className="absolute inset-0" style={{ maskImage: BACKDROP_TOP_FEATHER }}>
      <div
        style={{ maskImage: BACKDROP_EDGE_FEATHER }}
        className="absolute inset-0 opacity-90 transition-opacity duration-300 ease-out group-has-[form:focus-within]/home:opacity-100"
      >
        <GlyphField
          className={FULL_BLEED}
          style={{ opacity: GLYPH_BACKDROP_STRENGTH }}
          data-backdrop={scene.id}
          data-backdrop-mode="glyph"
          field={scene.field}
          charset={scene.charset}
          palette={scene.palette}
          scrim={COMPOSER_SCRIM}
          seed={seed}
          speed={scene.speed}
          stillTime={scene.stillTime}
        />
      </div>
    </div>
  );
}

export function HomeBackdrop() {
  const style = useBackdropStyle();
  const [ditherSeed] = useState(() => randomSeed(Math.random));

  return style === "dither" ? (
    <DitherBackdrop className={FULL_BLEED} seed={ditherSeed} />
  ) : (
    <GlyphBackdrop />
  );
}
