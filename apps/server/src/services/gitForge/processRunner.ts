import * as Effect from "effect/Effect";
import { gitSubprocessGate } from "../gitStatus/concurrency.ts";

export interface CommandResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
}

interface CommandOptions {
  readonly cwd?: string;
  readonly timeoutMs?: number;
  readonly env?: Readonly<Record<string, string>>;
}

export type CommandRunner = (
  argv: ReadonlyArray<string>,
  options?: CommandOptions,
) => Effect.Effect<CommandResult>;

const DEFAULT_TIMEOUT_MS = 20_000;

const NON_INTERACTIVE_ENV = {
  GIT_TERMINAL_PROMPT: "0",
  GCM_INTERACTIVE: "never",
  GH_PROMPT_DISABLED: "1",
  GH_NO_UPDATE_NOTIFIER: "1",
  GLAB_CHECK_UPDATE: "false",
  GIT_OPTIONAL_LOCKS: "0",
  NO_COLOR: "1",
};

const KILL_GRACE_MS = 2_000;

const spawnFailure = (error: unknown): CommandResult => ({
  exitCode: 127,
  stdout: "",
  stderr: error instanceof Error ? error.message : String(error),
  timedOut: false,
});

const stopProcess = async (proc: Bun.Subprocess) => {
  proc.kill();
  const escalate = setTimeout(() => proc.kill("SIGKILL"), KILL_GRACE_MS);
  await proc.exited;
  clearTimeout(escalate);
};

const awaitResult = async (
  proc: Bun.Subprocess<"ignore", "pipe", "pipe">,
  timeoutMs: number,
): Promise<CommandResult> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<CommandResult>((resolve) => {
    timer = setTimeout(() => {
      proc.kill();
      resolve({ exitCode: 124, stdout: "", stderr: "", timedOut: true });
    }, timeoutMs);
  });
  const completed = Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]).then(([stdout, stderr, exitCode]) => ({ exitCode, stdout, stderr, timedOut: false }));
  const result = await Promise.race([completed, deadline]);
  clearTimeout(timer);
  return result;
};

const isGitCommand = (argv: ReadonlyArray<string>): boolean => {
  const first = argv[0];
  if (first === undefined) return false;
  const base = first.replace(/\\/g, "/").split("/").pop()?.toLowerCase();
  return base === "git" || base === "git.exe";
};

const executeCommand: CommandRunner = (argv, options) =>
  Effect.suspend(() => {
    let proc: Bun.Subprocess<"ignore", "pipe", "pipe">;
    try {
      proc = Bun.spawn([...argv], {
        ...(options?.cwd !== undefined ? { cwd: options.cwd } : {}),
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        env: { ...process.env, ...NON_INTERACTIVE_ENV, ...options?.env },
        windowsHide: true,
      });
    } catch (error) {
      return Effect.succeed(spawnFailure(error));
    }
    const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    return Effect.promise(() => awaitResult(proc, timeoutMs).catch(spawnFailure)).pipe(
      Effect.onInterrupt(() => Effect.promise(() => stopProcess(proc))),
    );
  });

export const runCommand: CommandRunner = (argv, options) =>
  isGitCommand(argv)
    ? gitSubprocessGate.run(executeCommand(argv, options))
    : executeCommand(argv, options);

export const commandFailure = (result: CommandResult, fallback: string): string => {
  if (result.timedOut) return `${fallback} (timed out)`;
  const text = result.stderr.trim() || result.stdout.trim();
  return text.length > 0 ? text : fallback;
};
