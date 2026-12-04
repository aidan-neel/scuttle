import type { DitherAccentSpec } from "@/components/backdrop/accents";
import { useDitherBackground } from "@/components/settings/preferences.ts";
import { DitherShader } from "@/lib/dither/shader";
import { isSoftwareRenderer } from "@/lib/renderMode";

export function DitherAccent({
  accent,
  className,
}: {
  readonly accent: DitherAccentSpec;
  readonly className?: string;
}) {
  const animate = useDitherBackground();
  if (isSoftwareRenderer()) {
    return null;
  }

  return (
    <DitherShader
      data-dither-accent=""
      field={accent.field}
      palette={accent.palette}
      matrix={accent.matrix}
      cell={accent.cell}
      speed={accent.speed}
      animate={animate}
      fps={accent.fps}
      stillTime={accent.stillTime}
      fallback={null}
      className={className}
    />
  );
}
