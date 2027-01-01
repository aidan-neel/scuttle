import type { Database } from "bun:sqlite";
import type { RunWorkers } from "../agent/agentWorkerSlots.ts";
import { readRunWorkerCap } from "./governanceStore.ts";
import { countRunWorkers, readOpenPause, readRunThreads, runRootOf } from "./runBudget.ts";

export const makeRunWorkers = (db: Database, serverLimit: () => number | null): RunWorkers => ({
  rootOf: (threadId) => runRootOf(db, threadId),
  isFull: (rootId, reserved) => {
    if (readOpenPause(db, rootId)) return true;
    const cap = readRunWorkerCap(db, serverLimit());
    return cap !== null && countRunWorkers(db, readRunThreads(db, rootId)) + reserved >= cap;
  },
});
