import { DEFAULT_RUN_CAPS } from "@scuttle/contracts";
import type { RunGovernor } from "../../src/services/governance/runGovernor.ts";

export const unlimitedRuns: RunGovernor = {
  admitTurn: () => {},
  admitWorker: () => {},
  checkSpend: () => {},
  status: () => ({
    kind: "within",
    usage: { spendUsd: 0, turns: 0, reviewRounds: 0, activeWorkers: 0 },
    caps: DEFAULT_RUN_CAPS,
  }),
  takeResumed: () => [],
};
