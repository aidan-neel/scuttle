import { createHighlighterCore, type HighlighterCore, type ThemedToken } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import type {
  HighlightedLines,
  HighlightedToken,
  HighlightRequest,
  HighlightThemeMode,
} from "./codeHighlightProtocol.ts";
import type { CodeLanguage } from "./codeLanguages.ts";

type LanguageInput = Parameters<HighlighterCore["loadLanguage"]>[0];

const THEME_BY_MODE: Record<HighlightThemeMode, string> = {
  dark: "github-dark-default",
  light: "github-light-default",
};

const LANG_LOADERS: Readonly<Record<CodeLanguage, () => Promise<{ default: LanguageInput }>>> = {
  typescript: () => import("shiki/langs/typescript.mjs"),
  tsx: () => import("shiki/langs/tsx.mjs"),
  javascript: () => import("shiki/langs/javascript.mjs"),
  jsx: () => import("shiki/langs/jsx.mjs"),
  json: () => import("shiki/langs/json.mjs"),
  bash: () => import("shiki/langs/bash.mjs"),
  python: () => import("shiki/langs/python.mjs"),
  rust: () => import("shiki/langs/rust.mjs"),
  go: () => import("shiki/langs/go.mjs"),
  html: () => import("shiki/langs/html.mjs"),
  css: () => import("shiki/langs/css.mjs"),
  sql: () => import("shiki/langs/sql.mjs"),
  yaml: () => import("shiki/langs/yaml.mjs"),
  toml: () => import("shiki/langs/toml.mjs"),
  markdown: () => import("shiki/langs/markdown.mjs"),
  diff: () => import("shiki/langs/diff.mjs"),
  docker: () => import("shiki/langs/docker.mjs"),
  graphql: () => import("shiki/langs/graphql.mjs"),
  c: () => import("shiki/langs/c.mjs"),
  cpp: () => import("shiki/langs/cpp.mjs"),
  java: () => import("shiki/langs/java.mjs"),
  ruby: () => import("shiki/langs/ruby.mjs"),
  swift: () => import("shiki/langs/swift.mjs"),
  kotlin: () => import("shiki/langs/kotlin.mjs"),
  csharp: () => import("shiki/langs/csharp.mjs"),
  zig: () => import("shiki/langs/zig.mjs"),
  svelte: () => import("shiki/langs/svelte.mjs"),
  vue: () => import("shiki/langs/vue.mjs"),
  xml: () => import("shiki/langs/xml.mjs"),
};

const languageLoads = new Map<CodeLanguage, Promise<void>>();

let highlighterPending: Promise<HighlighterCore> | null = null;

// Kept self-contained so the highlight worker chunk never pulls in the main boot chunk.
const getHighlighter = (): Promise<HighlighterCore> => {
  if (highlighterPending !== null) return highlighterPending;
  const created = createHighlighterCore({
    themes: [
      import("shiki/themes/github-dark-default.mjs"),
      import("shiki/themes/github-light-default.mjs"),
    ],
    langs: [],
    engine: createJavaScriptRegexEngine(),
  }).catch((error: unknown) => {
    highlighterPending = null;
    throw error;
  });
  highlighterPending = created;
  return created;
};

const loadLanguage = (highlighter: HighlighterCore, lang: CodeLanguage): Promise<void> => {
  const existing = languageLoads.get(lang);
  if (existing !== undefined) return existing;

  const load = LANG_LOADERS[lang]().then((mod) => highlighter.loadLanguage(mod.default));
  languageLoads.set(lang, load);
  load.catch(() => languageLoads.delete(lang));
  return load;
};

/** Adjacent tokens of one color render identically as one span, so they ship as one. */
const mergeLine = (tokens: ReadonlyArray<ThemedToken>): ReadonlyArray<HighlightedToken> => {
  const merged: Array<{ content: string; color: string | undefined }> = [];
  for (const token of tokens) {
    const last = merged.at(-1);
    if (last !== undefined && last.color === token.color) {
      last.content += token.content;
      continue;
    }

    merged.push({ content: token.content, color: token.color });
  }

  return merged;
};

export const highlightLines = async ({
  code,
  lang,
  mode,
}: HighlightRequest): Promise<HighlightedLines> => {
  const highlighter = await getHighlighter();
  await loadLanguage(highlighter, lang);
  const { tokens } = highlighter.codeToTokens(code, { lang, theme: THEME_BY_MODE[mode] });

  return tokens.map(mergeLine);
};
