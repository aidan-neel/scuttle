import { motifInk, type WorkerMotif } from "@/components/ui/ditherPixels.ts";

export interface CrewLook {
  readonly motif: WorkerMotif;
  readonly color: string;
}

const LOOKS: readonly [CrewLook, ...CrewLook[]] = [
  { motif: "ring", color: motifInk("green") },
  { motif: "blocks", color: motifInk("blue") },
  { motif: "diamond", color: motifInk("pink") },
  { motif: "frame", color: motifInk("yellow") },
];

/** The disc behind a crew mark. The default disc is lighter than the sidebar in light themes. */
export const CREW_DISC = "bg-[light-dark(var(--wash-strong),var(--color-raised))]";

/** Crew keep their place in the Captain's list, so a place is enough to tell them apart. */
export const crewLook = (place: number): CrewLook => LOOKS[place % LOOKS.length] ?? LOOKS[0];
