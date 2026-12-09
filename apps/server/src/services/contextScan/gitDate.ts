export const GIT_DATE_CONCURRENCY = 8;

const GIT_TIMEOUT_MS = 10_000;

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

const runGit = async (cwd: string, args: ReadonlyArray<string>): Promise<string | null> => {
  try {
    const proc = Bun.spawn(["git", "-C", cwd, ...args], {
      stdout: "pipe",
      stderr: "ignore",
      stdin: "ignore",
      timeout: GIT_TIMEOUT_MS,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" },
    });
    const [output, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    return exitCode === 0 ? output.trim() : null;
  } catch {
    return null;
  }
};

export const readHeadSha = async (cwd: string): Promise<string | undefined> => {
  const output = await runGit(cwd, ["rev-parse", "--verify", "HEAD"]);
  return output !== null && /^[0-9a-f]{40,64}$/.test(output) ? output : undefined;
};

export const dateFile = async (input: {
  readonly cwd: string;
  readonly relPath: string;
  readonly mtimeMs: number;
  readonly inGit: boolean;
}): Promise<FileDate> => {
  const mtimeIso = new Date(input.mtimeMs).toISOString();
  if (!input.inGit) return { lastModifiedIso: mtimeIso };
  const output = await runGit(input.cwd, ["log", "-1", "--format=%ct %H", "--", input.relPath]);
  const match = output === null ? null : /^(\d+) ([0-9a-f]{40,64})$/.exec(output);
  if (match === null) return { lastModifiedIso: mtimeIso };
  return {
    lastModifiedIso: new Date(Number(match[1]) * 1000).toISOString(),
    lastCommitSha: match[2]!,
  };
};

export const ageInDays = (lastModifiedIso: string, nowMs: number): number =>
  Math.max(0, Math.floor((nowMs - Date.parse(lastModifiedIso)) / MS_PER_DAY));
