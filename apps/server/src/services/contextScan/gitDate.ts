import { readHeadShaFromDisk } from "./gitHead.ts";

export const GIT_DATE_CONCURRENCY = 8;

export const SCAN_DEADLINE_MS = 5_000;

const GIT_TIMEOUT_MS = 10_000;

let activeGit = 0;

const gitWaiters: Array<() => void> = [];

/** One process-wide pool, so concurrent scans of different checkouts together never exceed the cap. */
const acquireGitSlot = async (): Promise<void> => {
  if (activeGit < GIT_DATE_CONCURRENCY) {
    activeGit += 1;
    return;
  }
  await new Promise<void>((resolve) => gitWaiters.push(resolve));
};

const releaseGitSlot = (): void => {
  const next = gitWaiters.shift();
  if (next === undefined) activeGit -= 1;
  else next();
};

const MS_PER_DAY = 86_400_000;

export interface FileDate {
  readonly lastModifiedIso: string;
  readonly lastCommitSha?: string;
}

export const mapWithConcurrency = async <A, B>(
  items: ReadonlyArray<A>,
  limit: number,
  fn: (item: A, index: number) => Promise<B>,
): Promise<ReadonlyArray<B>> => {
  const results: B[] = Array.from({ length: items.length });
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await fn(items[index]!, index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
};

const runGit = async (
  cwd: string,
  args: ReadonlyArray<string>,
  deadlineAtMs: number,
): Promise<string | null> => {
  if (deadlineAtMs - Date.now() <= 0) return null;
  await acquireGitSlot();
  try {
    const timeout = Math.min(GIT_TIMEOUT_MS, deadlineAtMs - Date.now());
    if (timeout <= 0) return null;
    const proc = Bun.spawn(["git", "--literal-pathspecs", "-C", cwd, ...args], {
      stdout: "pipe",
      stderr: "ignore",
      stdin: "ignore",
      timeout,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" },
    });
    const [output, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    return exitCode === 0 ? output.trim() : null;
  } catch {
    return null;
  } finally {
    releaseGitSlot();
  }
};

export const readHeadSha = async (
  cwd: string,
  deadlineAtMs = Date.now() + SCAN_DEADLINE_MS,
): Promise<string | undefined> => {
  const fromDisk = await readHeadShaFromDisk(cwd);
  if (fromDisk !== undefined) return fromDisk;
  const output = await runGit(cwd, ["rev-parse", "--verify", "HEAD"], deadlineAtMs);
  return output !== null && /^[0-9a-f]{40,64}$/.test(output) ? output : undefined;
};

export const dateFile = async (input: {
  readonly cwd: string;
  readonly relPath: string;
  readonly mtimeMs: number;
  readonly headSha: string | undefined;
  readonly deadlineAtMs: number;
}): Promise<FileDate> => {
  const mtimeIso = new Date(input.mtimeMs).toISOString();
  if (input.headSha === undefined) return { lastModifiedIso: mtimeIso };
  const output = await runGit(
    input.cwd,
    ["log", "-1", "--format=%ct %H", input.headSha, "--", input.relPath],
    input.deadlineAtMs,
  );
  const match = output === null ? null : /^(\d+) ([0-9a-f]{40,64})$/.exec(output);
  if (match === null) return { lastModifiedIso: mtimeIso };
  return {
    lastModifiedIso: new Date(Number(match[1]) * 1000).toISOString(),
    lastCommitSha: match[2]!,
  };
};

export const ageInDays = (lastModifiedIso: string, nowMs: number): number =>
  Math.max(0, Math.floor((nowMs - Date.parse(lastModifiedIso)) / MS_PER_DAY));
