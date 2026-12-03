import type { Database } from "bun:sqlite";
import type { AgentMemory } from "@scuttle/contracts";
import {
  listRecentMemories,
  normalizeMemoryTitle,
  searchTokens,
  updateMemoryRow,
} from "./agentMemoryStore.ts";

const SCANNED = 200;
const SIMILARITY = 0.85;
// Fewer words than this look alike by chance, so only an equal title joins short memories.
const MIN_COMPARED_WORDS = 5;

interface DuplicateGroup {
  readonly survivor: AgentMemory;
  readonly duplicates: AgentMemory[];
}

// Search drops "not" and friends as stopwords, so two memories can share every word and disagree.
const NEGATION = /\b(?:not|no|nor|never|none|without|cannot|\w+n't)\b/gi;

const negations = (memory: AgentMemory): number =>
  `${memory.title} ${memory.content}`.match(NEGATION)?.length ?? 0;

const comparedWords = (memory: AgentMemory): ReadonlySet<string> =>
  new Set(searchTokens(`${memory.title} ${memory.content}`, Infinity));

const jaccard = (a: ReadonlySet<string>, b: ReadonlySet<string>): number => {
  const shared = [...a].filter((word) => b.has(word)).length;
  return shared / (a.size + b.size - shared);
};

const repeats = (older: AgentMemory, newer: AgentMemory): boolean => {
  if (older.category !== newer.category) return false;
  if (normalizeMemoryTitle(older.title) === normalizeMemoryTitle(newer.title)) return true;
  const olderWords = comparedWords(older);
  const newerWords = comparedWords(newer);
  return (
    Math.min(olderWords.size, newerWords.size) >= MIN_COMPARED_WORDS &&
    negations(older) === negations(newer) &&
    jaccard(olderWords, newerWords) >= SIMILARITY
  );
};

// Each memory is compared with survivors only, so a chain of small edits cannot pull in a
// memory that no longer resembles the newest one.
const groupDuplicates = (
  newestFirst: ReadonlyArray<AgentMemory>,
): ReadonlyArray<DuplicateGroup> => {
  const groups: DuplicateGroup[] = [];
  for (const memory of newestFirst) {
    const group = groups.find(({ survivor }) => repeats(memory, survivor));
    if (group) group.duplicates.push(memory);
    else groups.push({ survivor: memory, duplicates: [] });
  }
  return groups;
};

/** Supersedes active memories that repeat a newer one, and returns the ones it superseded. */
export const consolidateDuplicateMemories = (
  db: Database,
  agentId: string,
  now: string,
): ReadonlyArray<AgentMemory> =>
  db.transaction(() =>
    groupDuplicates(listRecentMemories(db, agentId, SCANNED)).flatMap(
      ({ survivor, duplicates }) => {
        const newest = duplicates[0];
        if (!newest) return [];
        const superseded = duplicates.map((memory) => ({ ...memory, supersededAt: now }));
        for (const memory of superseded) updateMemoryRow(db, memory);
        updateMemoryRow(db, {
          ...survivor,
          pinned: survivor.pinned || duplicates.some((memory) => memory.pinned),
          supersedesId: survivor.supersedesId ?? newest.id,
        });
        return superseded;
      },
    ),
  )();
