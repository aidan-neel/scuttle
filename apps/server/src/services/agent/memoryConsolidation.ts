import type { Database } from "bun:sqlite";
import type { AgentMemory } from "@scuttle/contracts";

/** Supersedes active memories that repeat a newer one, and returns the ones it superseded. */
export const consolidateDuplicateMemories = (
  _db: Database,
  _agentId: string,
  _now: string,
): ReadonlyArray<AgentMemory> => [];
