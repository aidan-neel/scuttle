import type { Token } from "marked";
import { lexMarkdown } from "./markdownLex.ts";

const UNSETTLED_LINE = /^ {0,3}(?:`+[^`\n]*|~{3,}.*|[-=]+ *)$/;

export const settledStreamingText = (text: string): string => {
  const lineStart = text.lastIndexOf("\n") + 1;
  return UNSETTLED_LINE.test(text.slice(lineStart)) ? text.slice(0, lineStart) : text;
};

/**
 * The first inline token the unfinished source can still change: the last one, plus any before it
 * that no whitespace separates from it.
 */
export const openTailStart = (tokens: ReadonlyArray<{ readonly raw: string }>): number => {
  let start = tokens.length - 1;
  while (start > 0 && !/\s/.test(tokens[start]?.raw ?? "")) start -= 1;
  return start;
};

export interface MarkdownStreamCache {
  prefixLength: number;
  rawPrefix: string;
  tokens: Token[];
  fullFallback: boolean;
}

export const createMarkdownStreamCache = (): MarkdownStreamCache => ({
  prefixLength: 0,
  rawPrefix: "",
  tokens: [],
  fullFallback: false,
});

const resetCache = (cache: MarkdownStreamCache): void => {
  cache.prefixLength = 0;
  cache.rawPrefix = "";
  cache.tokens = [];
  cache.fullFallback = false;
};

const containsDefToken = (tokens: ReadonlyArray<Token>): boolean => {
  for (const token of tokens) {
    if (token.type === "def") return true;
    if ("tokens" in token && Array.isArray(token.tokens) && containsDefToken(token.tokens)) {
      return true;
    }
    if ("items" in token && Array.isArray(token.items) && containsDefToken(token.items)) {
      return true;
    }
  }
  return false;
};

export function lexStreamingMarkdown(
  text: string,
  cache: MarkdownStreamCache,
): { readonly settled: ReadonlyArray<Token>; readonly tail: ReadonlyArray<Token> } {
  const rawSettled = settledStreamingText(text);
  // marked normalizes CRLF/CR to LF before populating token.raw, so match that coordinate space.
  const settledInput = rawSettled.includes("\r") ? rawSettled.replace(/\r\n?/g, "\n") : rawSettled;

  if (cache.fullFallback || !settledInput.startsWith(cache.rawPrefix)) {
    resetCache(cache);
  }

  const tailTokens = lexMarkdown(settledInput.slice(cache.prefixLength));

  if (Object.keys(tailTokens.links).length > 0 || containsDefToken(tailTokens)) {
    const fullTokens = cache.prefixLength === 0 ? tailTokens : lexMarkdown(settledInput);
    resetCache(cache);
    cache.fullFallback = true;
    return { settled: cache.tokens, tail: fullTokens };
  }

  if (tailTokens.length >= 3) {
    const promoteCount = tailTokens.length - 2;
    const promoted = tailTokens.slice(0, promoteCount);
    for (const token of promoted) {
      cache.prefixLength += token.raw.length;
    }
    cache.tokens = cache.tokens.concat(promoted);
    cache.rawPrefix = settledInput.slice(0, cache.prefixLength);
    return {
      settled: cache.tokens,
      tail: tailTokens.slice(promoteCount),
    };
  }

  return {
    settled: cache.tokens,
    tail: tailTokens,
  };
}
