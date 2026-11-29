import { useEffect, useState } from "react";
import { createHighlighterCore, type HighlighterCore, type ThemedToken } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";

export type HighlightThemeMode = "dark" | "light";

const THEME_BY_MODE: Record<HighlightThemeMode, string> = {
  dark: "github-dark-default",
  light: "github-light-default",
};

const LANG_ALIASES: Readonly<Record<string, string>> = {
  ts: "typescript",
  tsx: "tsx",
  js: "javascript",
  jsx: "jsx",
  mjs: "javascript",
  cjs: "javascript",
  py: "python",
  rb: "ruby",
  rs: "rust",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  yml: "yaml",
  md: "markdown",
  mdx: "markdown",
  dockerfile: "docker",
  "c++": "cpp",
  cxx: "cpp",
  cc: "cpp",
  h: "c",
  hpp: "cpp",
  kt: "kotlin",
  cs: "csharp",
  plaintext: "text",
  txt: "text",
};

const LANG_LOADERS: Readonly<Record<string, () => Promise<unknown>>> = {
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

export const normalizeCodeLanguage = (raw: string | undefined): string | null => {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase().split(/\s+/)[0] ?? "";
  if (cleaned.length === 0) return null;
  const mapped = LANG_ALIASES[cleaned] ?? cleaned;
  return Object.hasOwn(LANG_LOADERS, mapped) ? mapped : null;
};

let highlighterPromise: Promise<HighlighterCore> | null = null;
const loadedLangs = new Set<string>();
const pendingLangs = new Map<string, Promise<void>>();

const MAX_TOKEN_CACHE = 240;
const tokenCache = new Map<string, ReadonlyArray<ReadonlyArray<ThemedToken>>>();

const getHighlighter = (): Promise<HighlighterCore> => {
  highlighterPromise ??= createHighlighterCore({
    themes: [
      import("shiki/themes/github-dark-default.mjs"),
      import("shiki/themes/github-light-default.mjs"),
    ],
    langs: [],
    engine: createJavaScriptRegexEngine(),
  });
  return highlighterPromise;
};

const ensureLanguageLoaded = async (highlighter: HighlighterCore, lang: string): Promise<void> => {
  if (loadedLangs.has(lang)) return;
  const existing = pendingLangs.get(lang);
  if (existing !== undefined) return existing;
  const loader = LANG_LOADERS[lang];
  if (loader === undefined) return;
  const task = loader()
    .then(async (mod) => {
      await highlighter.loadLanguage(mod as Parameters<HighlighterCore["loadLanguage"]>[0]);
      loadedLangs.add(lang);
    })
    .finally(() => {
      pendingLangs.delete(lang);
    });
  pendingLangs.set(lang, task);
  return task;
};

const cacheKey = (lang: string, mode: HighlightThemeMode, code: string) =>
  `${lang}\0${mode}\0${code}`;

const rememberTokens = (key: string, lines: ReadonlyArray<ReadonlyArray<ThemedToken>>) => {
  if (tokenCache.size >= MAX_TOKEN_CACHE) {
    const oldest = tokenCache.keys().next().value;
    if (oldest !== undefined) tokenCache.delete(oldest);
  }
  tokenCache.set(key, lines);
};

export const highlightCodeTokens = async (
  code: string,
  rawLang: string | undefined,
  mode: HighlightThemeMode,
): Promise<ReadonlyArray<ReadonlyArray<ThemedToken>> | null> => {
  const lang = normalizeCodeLanguage(rawLang);
  if (lang === null) return null;
  const key = cacheKey(lang, mode, code);
  const cached = tokenCache.get(key);
  if (cached !== undefined) return cached;
  const highlighter = await getHighlighter();
  await ensureLanguageLoaded(highlighter, lang);
  if (!loadedLangs.has(lang)) return null;
  const { tokens } = highlighter.codeToTokens(code, {
    lang,
    theme: THEME_BY_MODE[mode],
  });
  rememberTokens(key, tokens);
  return tokens;
};

export function useHighlightedCode(
  code: string,
  rawLang: string | undefined,
  mode: HighlightThemeMode,
): ReadonlyArray<ReadonlyArray<ThemedToken>> | null {
  const lang = normalizeCodeLanguage(rawLang);
  const key = lang === null ? null : cacheKey(lang, mode, code);
  const cached = key === null ? null : (tokenCache.get(key) ?? null);
  const [resolved, setResolved] = useState<{
    readonly key: string;
    readonly tokens: ReadonlyArray<ReadonlyArray<ThemedToken>>;
  } | null>(null);

  useEffect(() => {
    if (key === null || cached !== null) return;
    let active = true;
    void highlightCodeTokens(code, rawLang, mode)
      .then((tokens) => {
        if (active && tokens !== null) setResolved({ key, tokens });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [code, rawLang, mode, key, cached]);

  if (cached !== null) return cached;
  return resolved !== null && resolved.key === key ? resolved.tokens : null;
}
