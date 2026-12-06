import { type CrewCounts, crewSummary } from "@/lib/livePresence.ts";
import type { CrewScope } from "./useCrew.ts";

/**
 * The rail header's summary from fullest to most compact. Each step drops the lowest-priority
 * part (done, then working), so who needs you is the last thing to go.
 */
export function summaryOptions(
  counts: CrewCounts,
  scope: CrewScope = "live",
): ReadonlyArray<string> {
  const options = [
    counts,
    { ...counts, done: 0 },
    { working: 0, needsYou: counts.needsYou, done: 0 },
  ]
    .map(crewSummary)
    .filter((option) => option !== "");
  const unique = [...new Set(options)];
  if (unique.length === 0) return ["No workers yet"];

  return scope === "last-round" ? unique.map((option) => `Last round · ${option}`) : unique;
}
