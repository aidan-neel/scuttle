import type { CodeLanguage } from "./codeLanguages.ts";

/** Longer code stays plain text: highlighting it would cost more than it helps reading. */
export const MAX_HIGHLIGHT_CHARS = 120_000;

export type HighlightThemeMode = "dark" | "light";

export interface HighlightedToken {
  readonly content: string;
  readonly color?: string | undefined;
}

export type HighlightedLines = ReadonlyArray<ReadonlyArray<HighlightedToken>>;

export interface HighlightRequest {
  readonly code: string;
  readonly lang: CodeLanguage;
  readonly mode: HighlightThemeMode;
}

export interface HighlightJobMessage {
  readonly id: number;
  readonly request: HighlightRequest;
}

export interface HighlightResultMessage {
  readonly id: number;
  readonly lines: HighlightedLines | null;
}

export interface HighlightTransport {
  readonly highlight: (request: HighlightRequest) => Promise<HighlightedLines | null>;
}

export const highlightKey = ({ code, lang, mode }: HighlightRequest) => `${mode}\0${lang}\0${code}`;
