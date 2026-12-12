import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export const TEST_ROOTS = [
  "packages",
  "apps/server",
  "apps/web",
  "apps/desktop",
  "apps/site",
  "apps/cli",
  "scripts/tests",
] as const;

const EXCLUDED_SEGMENTS = ["node_modules", "dist"] as const;
const EXCLUDED_PREFIXES = ["apps/desktop/src-tauri/"] as const;
const TEST_FILE_GLOB = new Bun.Glob("**/*.test.{ts,tsx}");

export interface Shard {
  readonly index: number;
  readonly total: number;
}

export interface ShardArgs {
  readonly shard: Shard | null;
  readonly parallel: number;
  readonly list: boolean;
}

export const defaultParallel = (cpus = NodeOS.availableParallelism()) =>
  Math.min(8, Math.max(4, cpus));

export const parseShard = (value: string): Shard => {
  const match = /^(\d+)\/(\d+)$/.exec(value);
  const index = Number(match?.[1]);
  const total = Number(match?.[2]);

  if (match === null || total < 1 || index < 1 || index > total) {
    throw new Error(
      `Invalid shard "${value}". Use --shard <index>/<total> with 1 <= index <= total, e.g. --shard 1/4.`,
    );
  }

  return { index, total };
};

const parsePositiveInt = (flag: string, value: string | undefined) => {
  const parsed = Number(value);

  if (value === undefined || !Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`Invalid ${flag} "${value ?? ""}". Pass a positive integer, e.g. ${flag} 4.`);
  }

  return parsed;
};

export const parseShardArgs = (
  argv: ReadonlyArray<string>,
  cpus = NodeOS.availableParallelism(),
): ShardArgs => {
  let shard: Shard | null = null;
  let parallel = defaultParallel(cpus);
  let list = false;

  const queue = [...argv];

  for (let arg = queue.shift(); arg !== undefined; arg = queue.shift()) {
    const [flag, inline] = arg.split("=", 2);
    const value = () => inline ?? queue.shift();

    if (flag === "--list") {
      list = true;
      continue;
    }

    if (flag === "--shard") {
      shard = parseShard(value() ?? "");
      continue;
    }

    if (flag === "--parallel") {
      parallel = parsePositiveInt(flag, value());
      continue;
    }

    throw new Error(
      `Unknown argument "${arg}". Supported: --shard <i>/<n>, --parallel <n>, --list.`,
    );
  }

  return { shard, parallel, list };
};

export const isExcludedTestPath = (path: string) => {
  const segments = path.split("/");

  return (
    EXCLUDED_PREFIXES.some((prefix) => path.startsWith(prefix)) ||
    EXCLUDED_SEGMENTS.some((segment) => segments.includes(segment))
  );
};

export const discoverTestFiles = (root: string): ReadonlyArray<string> => {
  const files = new Set<string>();

  for (const testRoot of TEST_ROOTS) {
    const cwd = NodePath.join(root, testRoot);

    if (!NodeFS.existsSync(cwd)) continue;

    for (const relative of TEST_FILE_GLOB.scanSync({ cwd, onlyFiles: true })) {
      const path = `${testRoot}/${relative.split(NodePath.sep).join("/")}`;

      if (!isExcludedTestPath(path)) files.add(path);
    }
  }

  return [...files].sort();
};

export const selectShard = (files: ReadonlyArray<string>, shard: Shard | null) => {
  const sorted = [...files].sort();

  if (shard === null) return sorted;

  return sorted.filter((_, position) => position % shard.total === shard.index - 1);
};

export const batchTestFiles = (files: ReadonlyArray<string>, budget: number) => {
  const batches: string[][] = [];
  let batch: string[] = [];
  let size = 0;
  for (const file of files) {
    const length = file.length + 5;
    if (batch.length && size + length > budget) {
      batches.push(batch);
      batch = [];
      size = 0;
    }
    batch.push(file);
    size += length;
  }
  if (batch.length) batches.push(batch);
  return batches;
};

const main = async () => {
  const args = parseShardArgs(process.argv.slice(2));
  const root = NodePath.join(import.meta.dirname, "..");
  const files = selectShard(discoverTestFiles(root), args.shard);
  const label = args.shard === null ? "all" : `${args.shard.index}/${args.shard.total}`;

  if (args.list) {
    process.stdout.write(files.length === 0 ? "" : `${files.join("\n")}\n`);

    return 0;
  }

  if (files.length === 0) {
    console.log(`Shard ${label} has no test files.`);

    return 0;
  }

  console.log(`Shard ${label}: ${files.length} test files, ${args.parallel} workers.`);

  // CreateProcess limits the entire command line to 32,767 UTF-16 code units.
  const batches = process.platform === "win32" ? batchTestFiles(files, 30_000) : [files];
  let result = 0;
  for (const batch of batches) {
    const proc = Bun.spawn(
      ["bun", "test", `--parallel=${args.parallel}`, ...batch.map((file) => `./${file}`)],
      { cwd: root, stdin: "ignore", stdout: "inherit", stderr: "inherit" },
    );
    const code = await proc.exited;
    if (code !== 0) result = code;
  }
  return result;
};

if (import.meta.main) {
  try {
    process.exit(await main());
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(2);
  }
}
