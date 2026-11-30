import type { Database } from "bun:sqlite";
import type { AgentMemory } from "@scuttle/contracts";
import { searchMemoryIndex, searchTokens } from "./agentMemoryStore.ts";
import { truncate } from "./agentText.ts";

const PROMPT_TOKENS = 24;
const CANDIDATES = 20;
const MATCH_LIMIT = 4;
// A shorter token matches whole words only, so "go" never finds "google".
const PREFIX_TOKEN_LENGTH = 4;
const LONG_PROMPT_TOKENS = 12;

export const formatMemoryLine = (memory: AgentMemory): string =>
  `- [${memory.category}${memory.pinned ? ", pinned" : ""}] (${memory.id}) ${truncate(memory.title, 120)}: ${truncate(memory.content, 240)}`;

// The index splits identifiers at underscores, so the words compared here must too.
const splitWords = (text: string, limit: number): ReadonlyArray<string> =>
  searchTokens(text.replaceAll("_", " "), limit);

const countHits = (tokens: ReadonlyArray<string>, memory: AgentMemory): number => {
  const words = new Set(splitWords(`${memory.title} ${memory.content}`, Infinity));
  return tokens.filter(
    (token) =>
      words.has(token) ||
      (token.length >= PREFIX_TOKEN_LENGTH && [...words].some((word) => word.startsWith(token))),
  ).length;
};

export interface MemoryQuery {
  readonly agentId: string;
  readonly message: string;
  /** Memories the context already holds. */
  readonly excludedIds: ReadonlyArray<string>;
}

/** Memories that share enough words with a user's message to be about it. */
export const matchMemories = (db: Database, query: MemoryQuery): ReadonlyArray<AgentMemory> => {
  const tokens = splitWords(query.message, PROMPT_TOKENS);
  const needed = Math.min(tokens.length, tokens.length > LONG_PROMPT_TOKENS ? 3 : 2);
  return searchMemoryIndex(db, query.agentId, tokens, CANDIDATES)
    .filter(
      (memory) => !query.excludedIds.includes(memory.id) && countHits(tokens, memory) >= needed,
    )
    .slice(0, MATCH_LIMIT);
};
