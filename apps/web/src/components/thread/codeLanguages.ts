export const CODE_LANGUAGES = [
  "typescript",
  "tsx",
  "javascript",
  "jsx",
  "json",
  "bash",
  "python",
  "rust",
  "go",
  "html",
  "css",
  "sql",
  "yaml",
  "toml",
  "markdown",
  "diff",
  "docker",
  "graphql",
  "c",
  "cpp",
  "java",
  "ruby",
  "swift",
  "kotlin",
  "csharp",
  "zig",
  "svelte",
  "vue",
  "xml",
] as const;

export type CodeLanguage = (typeof CODE_LANGUAGES)[number];

const SUPPORTED: ReadonlySet<string> = new Set(CODE_LANGUAGES);

const LANG_ALIASES: Readonly<Record<string, string>> = {
  ts: "typescript",
  js: "javascript",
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
};

const isCodeLanguage = (value: string): value is CodeLanguage => SUPPORTED.has(value);

export const normalizeCodeLanguage = (raw: string | undefined): CodeLanguage | null => {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase().split(/\s+/)[0] ?? "";
  const mapped = LANG_ALIASES[cleaned] ?? cleaned;
  return isCodeLanguage(mapped) ? mapped : null;
};
