import type { ThreadTurn } from "@scuttle/contracts";
import { singleLine } from "./compactionSections.ts";
import { privateNotes } from "./turnThoughts.ts";

const MAX_DECISIONS = 12;
const MAX_CARRIED_DECISIONS = 6;
const MAX_CARRIED_DECISION_CHARS = 300;
const DECISION_CUE =
  /\b(?:decid\w*|chose|chosen|choos\w*|going with|went with|instead of|because|so that|trade-?off|rather than|picked|settled on)\b/i;

export const dedupeNewestFirst = (
  items: ReadonlyArray<string>,
  limit = Infinity,
): ReadonlyArray<string> => {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const item of items) {
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(item);
    if (kept.length >= limit) break;
  }
  return kept;
};

/** The newest half, then an even spread of the rest down to the oldest, so early choices last. */
const keepAcrossSession = (
  newestFirst: ReadonlyArray<string>,
  limit: number,
): ReadonlyArray<string> => {
  if (newestFirst.length <= limit) return newestFirst;
  const newest = Math.ceil(limit / 2);
  const rest = newestFirst.slice(newest);
  const slots = limit - newest;
  return [
    ...newestFirst.slice(0, newest),
    ...rest.filter(
      (_, i) => Math.floor(((i + 1) * slots) / rest.length) > Math.floor((i * slots) / rest.length),
    ),
  ];
};

/** Every sentence where the assistant explained a choice, newest first. */
export const extractDecisions = (turns: ReadonlyArray<ThreadTurn>): ReadonlyArray<string> =>
  dedupeNewestFirst(
    [...turns]
      .reverse()
      .flatMap((turn) =>
        `${turn.assistantMessage}\n${privateNotes(turn)}`
          .replace(/```[\s\S]*?```/g, " ")
          .split(/(?<=[.!?])\s+|\n+/)
          .filter((sentence) => DECISION_CUE.test(sentence) && sentence.trim().length > 20),
      )
      .map((sentence) => `- ${singleLine(sentence.replace(/^[-*\d.)\s]+/, ""), 220)}`),
  );

/** This session's decisions, with room kept for the ones earlier sessions handed down. */
export const decisionLines = (
  turns: ReadonlyArray<ThreadTurn>,
  carried: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const fresh = extractDecisions(turns);
  const earlier = dedupeNewestFirst(
    carried.map((line) => singleLine(line, MAX_CARRIED_DECISION_CHARS)),
  );
  const reserved = Math.min(earlier.length, MAX_CARRIED_DECISIONS);
  const kept = keepAcrossSession(fresh, MAX_DECISIONS - reserved);
  return dedupeNewestFirst([...kept, ...keepAcrossSession(earlier, MAX_DECISIONS - kept.length)]);
};
