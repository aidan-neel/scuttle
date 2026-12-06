import { useEffect, useState } from "react";
import {
  BACKDROP_VARIANT_IDS,
  backdropKindOf,
  getBackdropVariant,
} from "@/components/backdrop/catalog";
import type { BackdropVariant } from "@/components/backdrop/catalog";
import {
  BACKDROP_EDGE_FEATHER,
  BACKDROP_TOP_FEATHER,
  COMPOSER_SCRIM,
  GLYPH_BACKDROP_STRENGTH,
} from "@/components/backdrop/blend";
import { DitherBackdrop } from "@/components/backdrop/DitherBackdrop";
import { drawFromBag, parseBag, unitRandom } from "@/components/backdrop/shuffle";
import type { ShuffleBag } from "@/components/backdrop/shuffle";
import { GlyphField } from "@/lib/glyph/GlyphField";

const BAG_KEY = "scuttle.backdrop.bag.v2";

const FULL_BLEED = "absolute inset-y-0 left-1/2 w-screen -translate-x-1/2";

export interface BackdropPick {
  readonly variant: BackdropVariant;
  readonly seed: number;
  readonly bag: ShuffleBag;
}

export const pickBackdrop = (bag: ShuffleBag, random: () => number): BackdropPick => {
  const draw = drawFromBag(bag, BACKDROP_VARIANT_IDS, random, backdropKindOf);

  return {
    bag: draw.bag,
    seed: Math.floor(unitRandom(random) * 997),
    variant: getBackdropVariant(draw.id),
  };
};

const sessionStore = (): Storage | null => {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
};

export function HomeBackdrop() {
  const [pick] = useState(() =>
    pickBackdrop(parseBag(sessionStore()?.getItem(BAG_KEY) ?? null), Math.random),
  );

  useEffect(() => {
    try {
      sessionStore()?.setItem(BAG_KEY, JSON.stringify(pick.bag));
    } catch {
      // Storage can be full or blocked; the next view simply reshuffles.
    }
  }, [pick]);

  const { variant, seed } = pick;
  if (variant.kind === "dither") {
    return <DitherBackdrop className={FULL_BLEED} preset={variant.preset} seed={seed} />;
  }

  return (
    <div className="absolute inset-0" style={{ maskImage: BACKDROP_TOP_FEATHER }}>
      <div
        style={{ maskImage: BACKDROP_EDGE_FEATHER }}
        className="absolute inset-0 opacity-90 transition-opacity duration-300 ease-out group-has-[form:focus-within]/home:opacity-100"
      >
        <GlyphField
          className={FULL_BLEED}
          style={{ opacity: GLYPH_BACKDROP_STRENGTH }}
          data-backdrop={variant.id}
          data-backdrop-mode="glyph"
          field={variant.scene.field}
          charset={variant.scene.charset}
          palette={variant.scene.palette}
          scrim={COMPOSER_SCRIM}
          seed={seed}
          speed={variant.scene.speed}
          stillTime={variant.scene.stillTime}
        />
      </div>
    </div>
  );
}
