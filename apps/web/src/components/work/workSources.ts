import { createContext } from "react";

export interface WorktreeSlot {
  readonly slot: number;
  readonly ports: ReadonlyArray<number>;
}

export interface WorkProof {
  readonly outcome: "passed" | "failed" | "running";
  readonly label: string;
}

/** Facts the board shows once the server reports them. Each lookup takes the thread that owns a change. */
export interface WorkSources {
  readonly slotOf: (threadId: string) => WorktreeSlot | null;
  readonly proofOf: (threadId: string) => WorkProof | null;
}

export const NO_WORK_SOURCES: WorkSources = { slotOf: () => null, proofOf: () => null };

export const WorkSourcesContext = createContext<WorkSources>(NO_WORK_SOURCES);
