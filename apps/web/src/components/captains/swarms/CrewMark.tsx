import type { WorkerMotif } from "@/components/ui/ditherPixels.ts";
import { WorkerMotifMark } from "@/components/ui/WorkerMotifMark.tsx";
import { cn } from "@/lib/utils";

export interface CrewLook {
  readonly motif: WorkerMotif;
  readonly color: string;
}

const SIZES = { sm: "size-4.5", md: "size-5", lg: "size-5.5" } as const;

export function CrewMark({
  look,
  size = "md",
}: {
  readonly look: CrewLook;
  readonly size?: keyof typeof SIZES;
}) {
  return (
    <WorkerMotifMark
      motif={look.motif}
      color={look.color}
      className={cn("bg-(--wash-strong)", SIZES[size])}
    />
  );
}

export const slotName = (slot: number) => `slot ${String(slot).padStart(2, "0")}`;
