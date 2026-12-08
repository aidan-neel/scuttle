import { type RefObject, useEffect, useState } from "react";
import { useNearViewport } from "@/lib/useNearViewport.ts";
import { createHighlightClient } from "./codeHighlightClient.ts";
import {
  type HighlightedLines,
  highlightKey,
  type HighlightThemeMode,
  MAX_HIGHLIGHT_CHARS,
} from "./codeHighlightProtocol.ts";
import { createDefaultTransport } from "./codeHighlightTransport.ts";
import { normalizeCodeLanguage } from "./codeLanguages.ts";

const client = createHighlightClient({ createTransport: createDefaultTransport });

/**
 * Highlighted lines for a code block, or null while it shows as plain text. A cached highlight
 * renders at once. Otherwise the block asks the worker only once it has settled (`live` is false)
 * and come near the viewport, so streaming and off-screen blocks cost nothing. Code longer than
 * `MAX_HIGHLIGHT_CHARS` always stays plain and never reaches the worker or the cache.
 */
export function useHighlightedCode(
  target: RefObject<Element | null>,
  code: string,
  rawLang: string | undefined,
  mode: HighlightThemeMode,
  live: boolean,
): HighlightedLines | null {
  const lang = code.length > MAX_HIGHLIGHT_CHARS ? null : normalizeCodeLanguage(rawLang);
  const key = lang === null ? null : highlightKey({ code, lang, mode });
  const cached = lang === null ? undefined : client.peek({ code, lang, mode });
  const near = useNearViewport(target, lang !== null && cached === undefined && !live);
  const [resolved, setResolved] = useState<{
    readonly key: string;
    readonly lines: HighlightedLines;
  } | null>(null);

  useEffect(() => {
    if (lang === null || cached !== undefined || live || !near) return;

    const requested = highlightKey({ code, lang, mode });
    return client.request({ code, lang, mode }, (lines) => setResolved({ key: requested, lines }));
  }, [code, lang, mode, cached, live, near]);

  if (cached !== undefined) return cached;
  return resolved !== null && resolved.key === key ? resolved.lines : null;
}
