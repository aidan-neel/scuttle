import type { DitherAccentSpec } from "@/components/backdrop/accents";
import { DitherShader } from "@/lib/dither/shader";
import { isSoftwareRenderer } from "@/lib/renderMode";

export function DitherAccent({
  accent,
  className,
}: {
  readonly accent: DitherAccentSpec;
  readonly className?: string;
}) {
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
      fps={accent.fps}
      stillTime={accent.stillTime}
      fallback={null}
      className={className}
    />
  );
}
