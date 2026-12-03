import type { AgentMemory, AgentMemoryCategory } from "@scuttle/contracts";

export interface MemoryCandidate {
  readonly memory: AgentMemory;
  readonly matchedWords: number;
  readonly longTitleHit: boolean;
  /** bm25 negated, so higher is more relevant. Its scale depends on every Bot's rows. */
  readonly relevance: number;
}

const WEIGHT = {
  coverage: 1,
  relevance: 0.25,
  pinned: 0.2,
  category: 0.1,
  recency: 0.05,
  // Showing a memory counts as a hit, so a larger weight would let it feed itself.
  hits: 0.03,
};

// Decisions and conventions are standing rules. Issue and PR notes are snapshots that go stale.
const CATEGORY_PRIORITY: Record<AgentMemoryCategory, number> = {
  decision: 1,
  convention: 1,
  fact: 0.5,
  context: 0.5,
  issue: 0,
  pr: 0,
};

const RECENCY_SCALE_MS = 30 * 24 * 60 * 60 * 1000;
const SATURATING_HITS = 50;

export const rankMemoryCandidates = (
  candidates: ReadonlyArray<MemoryCandidate>,
  now: number,
): ReadonlyArray<AgentMemory> => {
  const mostMatched = Math.max(...candidates.map((candidate) => candidate.matchedWords));
  const mostRelevant = Math.max(...candidates.map((candidate) => candidate.relevance));
  const score = ({ memory, matchedWords, relevance }: MemoryCandidate): number => {
    const age = Math.max(0, now - Date.parse(memory.updatedAt));
    const hits = Math.log1p(memory.hitCount ?? 0) / Math.log1p(SATURATING_HITS);
    return (
      WEIGHT.coverage * (matchedWords / mostMatched) +
      WEIGHT.relevance * (mostRelevant > 0 ? relevance / mostRelevant : 0) +
      WEIGHT.pinned * (memory.pinned ? 1 : 0) +
      WEIGHT.category * CATEGORY_PRIORITY[memory.category] +
      WEIGHT.recency / (1 + age / RECENCY_SCALE_MS) +
      WEIGHT.hits * Math.min(1, hits)
    );
  };
  return candidates
    .map((candidate) => ({ memory: candidate.memory, score: score(candidate) }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.memory.updatedAt.localeCompare(a.memory.updatedAt) ||
        a.memory.id.localeCompare(b.memory.id),
    )
    .map((ranked) => ranked.memory);
};
