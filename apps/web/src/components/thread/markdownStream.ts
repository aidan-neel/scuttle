import type { Token } from "marked";
import { lexMarkdown } from "./markdownLex.ts";
import { closePendingCodeSpan, createFenceScan, type FenceScan } from "./markdownPendingCode.ts";
import { trimPendingLink } from "./markdownPendingLink.ts";

const UNSETTLED_LINE = /^ {0,3}(?:`+[^`\n]*|~{3,}.*|[-=]+ *)$/;

export const settledStreamingText = (text: string, fences?: FenceScan): string => {
  const lineStart = text.lastIndexOf("\n") + 1;
  if (UNSETTLED_LINE.test(text.slice(lineStart))) return text.slice(0, lineStart);
  return closePendingCodeSpan(trimPendingLink(text, fences), fences);
};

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
  readonly fences: FenceScan;
}

export const createMarkdownStreamCache = (): MarkdownStreamCache => ({
  prefixLength: 0,
  rawPrefix: "",
  tokens: [],
  fullFallback: false,
  fences: createFenceScan(),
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

interface StreamedMarkdown {
  readonly settled: ReadonlyArray<Token>;
  readonly tail: ReadonlyArray<Token>;
  /** The settled text ends mid-word, so its last block is still growing. */
  readonly openEnd: boolean;
}

export function lexStreamingMarkdown(text: string, cache: MarkdownStreamCache): StreamedMarkdown {
  const rawSettled = settledStreamingText(text, cache.fences);
  const openEnd = !/\s$/.test(rawSettled);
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
    return { settled: cache.tokens, tail: fullTokens, openEnd };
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
      openEnd,
    };
  }

  return {
    settled: cache.tokens,
    tail: tailTokens,
    openEnd,
  };
}
