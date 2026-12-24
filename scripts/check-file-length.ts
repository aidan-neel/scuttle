import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const IGNORE_FILE = ".file-length-ignore";
const TRACKED_PATHSPECS = [
  "*.ts",
  "*.tsx",
  "*.js",
  "*.mjs",
  "*.css",
  "*.rs",
  "*.sh",
  ":!:*.d.ts",
  ":!:*.gen.*",
  ":!:**/generated/**",
  ":!:vendor/**",
];
const FALLBACK_ROOTS = ["apps", "packages", "crates", "scripts"];
const FALLBACK_EXTENSIONS = new Set([".ts", ".tsx", ".css", ".rs", ".sh"]);
const FALLBACK_SKIPPED_DIRS = new Set(["node_modules", "dist", "target"]);

// Two open changes can each pass near the limit and break it once both are merged.
const WARNING_BAND = 20;

const parseMax = (raw: string | undefined): number => {
  if (raw === undefined) return 500;

  const max = Number(raw);
  if (!Number.isInteger(max) || max <= 0) {
    console.error(`error: max lines must be a positive integer, got "${raw}".`);
    process.exit(2);
  }

  return max;
};

const trackedFiles = (): string[] => {
  const result = Bun.spawnSync(["git", "ls-files", "-z", "--", ...TRACKED_PATHSPECS], {
    stderr: "ignore",
  });
  if (!result.success) return [];

  return result.stdout.toString().split("\0").filter(Boolean);
};

const isFallbackSource = (name: string) =>
  FALLBACK_EXTENSIONS.has(NodePath.extname(name)) &&
  !name.endsWith(".d.ts") &&
  !name.includes(".gen.");

const workspaceFiles = (): string[] =>
  FALLBACK_ROOTS.filter((root) => NodeFS.existsSync(root)).flatMap((root) =>
    NodeFS.readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && isFallbackSource(entry.name))
      .map((entry) => NodePath.join(entry.parentPath, entry.name))
      .filter((path) => !path.split(NodePath.sep).some((part) => FALLBACK_SKIPPED_DIRS.has(part))),
  );

const ignoredFiles = (): Set<string> =>
  NodeFS.existsSync(IGNORE_FILE)
    ? new Set(NodeFS.readFileSync(IGNORE_FILE, "utf8").split("\n"))
    : new Set();

const countLines = (bytes: Uint8Array): number => {
  let lines = 0;
  for (let index = bytes.indexOf(10); index !== -1; index = bytes.indexOf(10, index + 1)) {
    lines += 1;
  }

  return lines;
};

const isFile = (path: string) => {
  try {
    return NodeFS.statSync(path).isFile();
  } catch {
    return false;
  }
};

const max = parseMax(process.argv[2]);
const tracked = trackedFiles();
const files = tracked.length > 0 ? tracked : workspaceFiles();
const ignored = ignoredFiles();
let failed = false;

for (const file of files) {
  if (ignored.has(file) || !isFile(file)) continue;

  const lines = countLines(NodeFS.readFileSync(file));
  if (lines > max) {
    console.error(`error: ${file} has ${lines} lines (max ${max}). Split it by responsibility.`);
    failed = true;
  } else if (lines >= max - WARNING_BAND) {
    console.warn(`warning: ${file} has ${lines} lines, close to the max of ${max}.`);
  }
}

if (!failed) console.log("file length ok");

process.exit(failed ? 1 : 0);
