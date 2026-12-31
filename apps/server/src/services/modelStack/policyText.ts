import type { Database } from "bun:sqlite";
import { readModelStackPolicy } from "./presetStore.ts";

const ESCALATION_RULE =
  "Escalation: start each task on the medium seat. When its typecheck, lint or tests fail and one fix does not clear them, hand the task to the high seat with the failing output. If it fails again, use the ultra seat.";

/** Lines the applied preset adds under the model stack an agent reads. */
export const policyLines = (db: Database): ReadonlyArray<string> =>
  readModelStackPolicy(db)?.escalateOnFailedChecks ? [ESCALATION_RULE] : [];
