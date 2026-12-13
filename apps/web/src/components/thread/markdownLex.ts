import { marked } from "marked";
import { createLruCache } from "@/lib/lruCache.ts";

/** A single reply longer than this is lexed once per change instead of being kept. */
const MAX_CACHED_TEXT = 64 * 1024;
const MAX_CACHED_WEIGHT = 4 * 1024 * 1024;
const CACHE_ENTRIES = 512;

type Tokens = ReturnType<typeof marked.lexer>;

const cache = createLruCache<string, Tokens>(CACHE_ENTRIES, {
  maxWeight: MAX_CACHED_WEIGHT,
  weigh: (key) => key.length,
});

// Passing options replaces marked's defaults, so GFM has to be restated.
const lex = (text: string, softWrapped: boolean) =>
  marked.lexer(text, { gfm: true, breaks: !softWrapped });

/**
 * Lexes hard-wrapped and soft-wrapped markdown. Settled turns and repeated thread switches reuse
 * the tokens, so callers must only read them and never mutate a token or the returned list.
 */
export const lexMarkdown = (text: string, softWrapped = false): Tokens => {
  if (text.length > MAX_CACHED_TEXT) return lex(text, softWrapped);

  const key = `${softWrapped ? "1" : "0"}:${text}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;

  const tokens = lex(text, softWrapped);
  cache.set(key, tokens);
  return tokens;
};
