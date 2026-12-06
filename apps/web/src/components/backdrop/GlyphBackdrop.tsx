import { useEffect, useState } from "react";
import {
  BACKDROP_VARIANT_IDS,
  backdropSceneOf,
  getBackdropVariant,
} from "@/components/backdrop/catalog";
import type { BackdropVariant } from "@/components/backdrop/catalog";
import { BACKDROP_STRENGTH, COMPOSER_SCRIM } from "@/components/backdrop/blend";
import { drawFromBag, parseBag, unitRandom } from "@/components/backdrop/shuffle";
import type { ShuffleBag } from "@/components/backdrop/shuffle";
import { GlyphField } from "@/lib/glyph/GlyphField";

const BAG_KEY = "scuttle.backdrop.bag.v2";

export interface BackdropPick {
  readonly variant: BackdropVariant;
  readonly seed: number;
  readonly bag: ShuffleBag;
}

export const pickBackdrop = (bag: ShuffleBag, random: () => number): BackdropPick => {
  const draw = drawFromBag(bag, BACKDROP_VARIANT_IDS, random, backdropSceneOf);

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

export function GlyphBackdrop({ className }: { readonly className?: string }) {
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

  const { variant } = pick;

  return (
    <GlyphField
      className={className}
      style={{ opacity: BACKDROP_STRENGTH[variant.mode.kind] }}
      data-backdrop={variant.id}
      data-backdrop-mode={variant.mode.kind}
      field={variant.scene.field}
      mode={variant.mode}
      cellHeight={variant.cellHeight}
      palette={variant.scene.palette}
      scrim={COMPOSER_SCRIM}
      seed={pick.seed}
      speed={variant.scene.speed}
      stillTime={variant.scene.stillTime}
    />
  );
}
