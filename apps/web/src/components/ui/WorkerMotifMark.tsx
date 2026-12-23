import { cn } from "@/lib/utils";
import { MOTIFS, type WorkerMotif } from "./ditherPixels.ts";

export function WorkerMotifMark({
  motif,
  color,
  cell = 1,
  className,
}: {
  readonly motif: WorkerMotif;
  readonly color: string;
  readonly cell?: 1 | 2;
  readonly className?: string;
}) {
  const rows = MOTIFS[motif];
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-5 shrink-0 place-items-center rounded-full bg-[light-dark(var(--color-composer),var(--color-raised))]",
        className,
      )}
    >
      <svg
        fill="currentColor"
        height={rows.length * cell}
        shapeRendering="crispEdges"
        style={{ color }}
        viewBox={`0 0 ${rows.length} ${rows.length}`}
        width={rows.length * cell}
      >
        {rows.flatMap((row, y) =>
          [...row].map((mark, x) =>
            mark === "#" ? <rect height="1" key={`${x}-${y}`} width="1" x={x} y={y} /> : null,
          ),
        )}
      </svg>
    </span>
  );
}
