import { CAUSTIC_RIPPLES } from "@/components/backdrop/ripples";
import { useTheme } from "@/components/settings/preferences.ts";
import { DitherShader } from "@/lib/dither/shader";

const { stillMoments } = CAUSTIC_RIPPLES;

export const ripplesStillTime = (seed: number): number =>
  stillMoments[Math.abs(Math.trunc(seed)) % stillMoments.length] ?? stillMoments[0];

export function DitherBackdrop({
  seed,
  className,
}: {
  readonly seed: number;
  readonly className?: string;
}) {
  const { ditherPalette } = useTheme();

  return (
    <div className="absolute inset-0 opacity-55 transition-opacity duration-300 ease-out group-has-[form:focus-within]/home:opacity-70">
      <DitherShader
        className={className}
        data-backdrop={CAUSTIC_RIPPLES.id}
        data-backdrop-mode="dither"
        field={CAUSTIC_RIPPLES.field}
        palette={ditherPalette}
        matrix={CAUSTIC_RIPPLES.matrix}
        cell={CAUSTIC_RIPPLES.cell}
        uniforms={CAUSTIC_RIPPLES.uniforms}
        animate={false}
        stillTime={ripplesStillTime(seed)}
        fallback={null}
      />
    </div>
  );
}
