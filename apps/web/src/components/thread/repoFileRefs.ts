export interface RepoFileRef {
  readonly path: string;
  readonly line: number | null;
}

const FILE_EXTENSIONS = new Set([
  "astro",
  "bash",
  "c",
  "cc",
  "cjs",
  "conf",
  "cpp",
  "cs",
  "css",
  "csv",
  "cts",
  "dart",
  "go",
  "gql",
  "graphql",
  "h",
  "hpp",
  "html",
  "ini",
  "java",
  "jsonc",
  "js",
  "json",
  "jsx",
  "kt",
  "less",
  "lock",
  "lua",
  "md",
  "mdx",
  "mjs",
  "mts",
  "php",
  "prisma",
  "proto",
  "py",
  "rb",
  "rs",
  "scss",
  "sh",
  "sql",
  "svelte",
  "svg",
  "swift",
  "toml",
  "ts",
  "tsx",
  "txt",
  "vue",
  "xml",
  "yaml",
  "yml",
  "zig",
  "zsh",
]);

const EXTENSIONLESS_FILES = new Set([
  "Dockerfile",
  "Makefile",
  "Justfile",
  "LICENSE",
  "Procfile",
  "Gemfile",
]);

const MAX_PATH_LENGTH = 240;
const SEGMENT = /^[A-Za-z0-9_@+.-]+$/;
const LINE_SUFFIX = /^(.*?)(?::(\d{1,7})(?::\d{1,5})?|#L(\d{1,7}))$/;
const LIBRARY_NAME = /^[A-Z][a-z]+\.js$/;

const hasKnownExtension = (name: string): boolean => {
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return false;
  return FILE_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
};

const isSafeSegment = (segment: string): boolean =>
  SEGMENT.test(segment) && segment !== "." && segment !== ".." && !segment.startsWith("-");

/**
 * Reads inline code as a checkout-relative file path (`README.md`, `apps/web/src/App.tsx:42`).
 * Only plain relative paths with a known file extension qualify, so URLs, flags, globs, commands,
 * and code expressions such as `turn.status` stay ordinary code.
 */
export const parseRepoFileRef = (text: string): RepoFileRef | null => {
  if (text.length === 0 || text.length > MAX_PATH_LENGTH || text !== text.trim()) return null;
  const suffix = LINE_SUFFIX.exec(text);
  const rawPath = suffix?.[1] ?? text;
  const rawLine = suffix?.[2] ?? suffix?.[3];
  const path = rawPath.startsWith("./") ? rawPath.slice(2) : rawPath;
  const segments = path.split("/");
  const name = segments.at(-1) ?? "";
  if (!segments.every(isSafeSegment)) return null;
  if (!hasKnownExtension(name) && !EXTENSIONLESS_FILES.has(name)) return null;
  if (segments.length === 1 && LIBRARY_NAME.test(name)) return null;
  const line = rawLine === undefined ? null : Number(rawLine);
  if (line === 0) return null;

  return { path, line };
};

export const formatRepoFileRef = (ref: RepoFileRef): string =>
  ref.line === null ? ref.path : `${ref.path}:${ref.line}`;
