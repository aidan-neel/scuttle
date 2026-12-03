import type { Database } from "bun:sqlite";
import type { AgentMemory } from "@scuttle/contracts";
import { findMemoryCandidates, searchTokens } from "./agentMemoryStore.ts";
import { type MemoryCandidate, rankMemoryCandidates } from "./memoryRanking.ts";
import { truncate } from "./agentText.ts";

const PROMPT_TOKENS = 24;
const MATCH_LIMIT = 4;
// A shorter token matches whole words only, so "go" never finds "google".
const PREFIX_TOKEN_LENGTH = 4;
const SHORT_PROMPT_TOKENS = 2;
const LONG_PROMPT_TOKENS = 12;

export const formatMemoryLine = (memory: AgentMemory): string =>
  `- [${memory.category}${memory.pinned ? ", pinned" : ""}] (${memory.id}) ${truncate(memory.title, 120)}: ${truncate(memory.content, 240)}`;

// Judged on matched words, because bm25 is too unstable on a small index to be a cutoff.
const isAbout = (candidate: MemoryCandidate, tokenCount: number): boolean => {
  if (tokenCount > LONG_PROMPT_TOKENS) return candidate.matchedWords >= 3;
  if (tokenCount <= SHORT_PROMPT_TOKENS) return candidate.matchedWords >= 1;
  return candidate.matchedWords >= 2 || candidate.longTitleHit;
};

export interface MemoryQuery {
  readonly agentId: string;
  readonly message: string;
  readonly excludedIds: ReadonlyArray<string>;
}

/** The memories most likely to be about a user's message, best first. */
export const matchMemories = (db: Database, query: MemoryQuery): ReadonlyArray<AgentMemory> => {
  // The index splits identifiers at underscores, so the words searched for must too.
  const tokens = searchTokens(query.message.replaceAll("_", " "), PROMPT_TOKENS);
  const candidates = findMemoryCandidates(db, query.agentId, tokens, PREFIX_TOKEN_LENGTH).filter(
    (candidate) =>
      !query.excludedIds.includes(candidate.memory.id) && isAbout(candidate, tokens.length),
  );
  return rankMemoryCandidates(candidates, Date.now()).slice(0, MATCH_LIMIT);
};
