import type { DitherAccentSpec } from "@/components/backdrop/accents";
import { ACCENT_STRENGTH } from "@/components/backdrop/blend";
import { useDitherBackground } from "@/components/settings/preferences.ts";
import { DitherShader } from "@/lib/dither/shader";
import { useSoftwareRenderer } from "@/lib/renderMode";

export function DitherAccent({
  accent,
  animate = true,
  className,
}: {
  readonly accent: DitherAccentSpec;
  readonly animate?: boolean;
  readonly className?: string;
}) {
  const animatedBackdrop = useDitherBackground();
  if (useSoftwareRenderer()) {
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
      animate={animate && animatedBackdrop}
      fps={accent.fps}
      stillTime={accent.stillTime}
      fallback={null}
      style={{ filter: `opacity(${ACCENT_STRENGTH})` }}
      className={className}
    />
  );
}
