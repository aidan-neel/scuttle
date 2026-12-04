import { useEffect, useState } from "react";
import { BACKDROP_SCENE_IDS, getBackdropScene } from "@/components/backdrop/catalog";
import type { BackdropScene } from "@/components/backdrop/scenes/kit";
import { drawFromBag, parseBag, unitRandom } from "@/components/backdrop/shuffle";
import type { ShuffleBag } from "@/components/backdrop/shuffle";
import { GlyphField } from "@/lib/glyph/GlyphField";

const BAG_KEY = "scuttle.backdrop.bag.v1";

const INKS = [
  "color-mix(in oklch, var(--color-fg) 12%, var(--color-canvas))",
  "color-mix(in oklch, var(--color-fg) 24%, var(--color-canvas))",
  "color-mix(in oklch, var(--color-fg) 42%, var(--color-canvas))",
] as const;

const ACCENT = "color-mix(in oklch, var(--color-warning) 62%, var(--color-canvas))";

export interface BackdropPick {
  readonly scene: BackdropScene;
  readonly seed: number;
  readonly bag: ShuffleBag;
}

export const pickBackdrop = (bag: ShuffleBag, random: () => number): BackdropPick => {
  const draw = drawFromBag(bag, BACKDROP_SCENE_IDS, random);

  return {
    bag: draw.bag,
    scene: getBackdropScene(draw.id),
    seed: Math.floor(unitRandom(random) * 997),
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

  return (
    <GlyphField
      className={className}
      data-backdrop={pick.scene.id}
      field={pick.scene.field}
      charset={pick.scene.charset}
      inks={INKS}
      accent={ACCENT}
      seed={pick.seed}
      speed={pick.scene.speed}
      stillTime={pick.scene.stillTime}
    />
  );
}
