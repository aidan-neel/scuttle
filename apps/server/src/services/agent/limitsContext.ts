import type { Database } from "bun:sqlite";
import type { ThreadId } from "@scuttle/shared/ids";
import type { CrewLimits } from "../../serverLimits.ts";
import { readCrewSpend } from "./agentBudget.ts";
import { countReviewRounds } from "./reviewRounds.ts";
import { type ContextItem, hashContext, readShownHashes } from "./turnContextItems.ts";

const dollars = (value: number) => `$${value.toFixed(2)}`;

const cap = (value: number | null, format: (value: number) => string = String) =>
  value === null ? "none" : format(value);

export const readLimitsContext = (
  db: Database,
  threadId: ThreadId,
  limits: CrewLimits,
): { readonly item: ContextItem; readonly changed: boolean } => {
  const spent = readCrewSpend(db, threadId);
  const rounds = countReviewRounds(db, threadId);
  const text = [
    "<scuttle_limits>",
    "Live limits of this Scuttle run, read when this turn started. They replace any limit, cap, or refusal from earlier turns or an earlier run of Scuttle, so go by these before you skip or cut down work.",
    `- Worker cost cap: ${cap(limits.workerMaxCostUsd, dollars)}`,
    `- Worker turn cap: ${cap(limits.workerMaxTurns)}`,
    `- Crew cost cap per request: ${cap(limits.crewMaxCostUsd, dollars)}`,
    `- Review rounds per request: ${cap(limits.maxReviewRounds)}`,
    `This request so far: workers spent ${dollars(spent)}, ${rounds} review ${rounds === 1 ? "round" : "rounds"} used.`,
    "</scuttle_limits>",
  ].join("\n");
  const seen = readShownHashes(db, threadId).get("limits");
  return {
    item: { key: "limits", text },
    // A session with no record took the block with its full context, so only new use repeats it.
    changed: seen !== hashContext(text) && (seen !== undefined || spent > 0 || rounds > 0),
  };
};
