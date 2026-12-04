const ACRONYMS = [
  "ai",
  "api",
  "aws",
  "cd",
  "ci",
  "cli",
  "cms",
  "cpu",
  "crm",
  "css",
  "csv",
  "db",
  "dns",
  "dom",
  "gcp",
  "gpu",
  "gui",
  "html",
  "http",
  "js",
  "json",
  "jwt",
  "llm",
  "mcp",
  "ml",
  "orm",
  "os",
  "pdf",
  "qa",
  "rpc",
  "sdk",
  "seo",
  "sql",
  "ssh",
  "ssr",
  "tcp",
  "ts",
  "tui",
  "ui",
  "url",
  "ux",
  "vm",
  "xml",
  "yaml",
];

const DISPLAY_WORDS = new Map<string, string>([
  ...ACRONYMS.map((word): [string, string] => [word, word.toUpperCase()]),
  ["ios", "iOS"],
  ["macos", "macOS"],
]);

const displayWord = (word: string): string =>
  DISPLAY_WORDS.get(word.toLowerCase()) ?? word.charAt(0).toUpperCase() + word.slice(1);

export const formatAgentName = (projectName: string, fallback: string): string => {
  const words = projectName
    .trim()
    .split(/[-_\s]+/)
    .filter((word) => word.length > 0)
    .map(displayWord);

  return words.length > 0 ? words.join(" ") : fallback;
};
