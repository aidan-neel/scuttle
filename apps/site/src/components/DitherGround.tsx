import { GROUND, groundDither } from "@/lib/dither";

const [, ...GROUND_PATHS] = groundDither();

export function DitherGround() {
  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${GROUND.columns} ${GROUND.rows}`}
      shapeRendering="crispEdges"
      className="ground"
    >
      {GROUND_PATHS.map((path, tone) => (
        <path key={tone} d={path} />
      ))}
    </svg>
  );
}
