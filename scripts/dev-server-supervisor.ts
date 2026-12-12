import { watch } from "node:fs";

const BACKOFF_BASE_MS = 500;
const BACKOFF_MAX_MS = 30_000;
const HEALTHY_RESET_MS = 60_000;
const FAILURES_BEFORE_RESTART = 3;
const STARTUP_GRACE_MS = 30_000;
const PROBE_INTERVAL_MS = 2_000;
const PROBE_TIMEOUT_MS = 2_000;

export const restartDelayMs = (attempt: number): number =>
  Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.min(attempt, 16));

export interface ProbeState {
  readonly startedAt: number;
  readonly healthySince: number | null;
  readonly everHealthy: boolean;
  readonly failures: number;
}

export type Probe =
  | { readonly exited: true }
  | { readonly exited: false; readonly healthy: boolean };

export type Verdict =
  | { readonly kind: "keep"; readonly state: ProbeState; readonly resetBackoff: boolean }
  | { readonly kind: "restart"; readonly reason: string };

export const initialProbeState = (now: number): ProbeState => ({
  startedAt: now,
  healthySince: null,
  everHealthy: false,
  failures: 0,
});

/** `bun --watch` keeps a crashed server dead until a file changes, so a failed probe counts too. */
export const judge = (state: ProbeState, probe: Probe, now: number): Verdict => {
  if (probe.exited) return { kind: "restart", reason: "the server process exited" };

  if (probe.healthy) {
    const healthySince = state.healthySince ?? now;
    return {
      kind: "keep",
      state: { ...state, healthySince, everHealthy: true, failures: 0 },
      resetBackoff: now - healthySince >= HEALTHY_RESET_MS,
    };
  }

  const failures = state.failures + 1;
  const judged = state.everHealthy || now - state.startedAt >= STARTUP_GRACE_MS;
  if (judged && failures >= FAILURES_BEFORE_RESTART) {
    return { kind: "restart", reason: `the server failed ${failures} health checks in a row` };
  }

  return { kind: "keep", state: { ...state, healthySince: null, failures }, resetBackoff: false };
};

export const devServerOptions = (
  repoRoot: string,
  env: Readonly<Record<string, string | undefined>>,
): SupervisorOptions => {
  const origin =
    env.SCUTTLE_SERVER_PROXY_TARGET ?? `http://127.0.0.1:${env.SCUTTLE_PORT ?? env.PORT ?? 4310}`;
  return {
    command:
      process.platform === "win32"
        ? [process.execPath, "src/main.ts"]
        : ["bun", "--watch", "src/main.ts"],
    watchDirs:
      process.platform === "win32"
        ? [
            `${repoRoot}/apps/server/src`,
            `${repoRoot}/packages/contracts/src`,
            `${repoRoot}/packages/shared/src`,
          ]
        : [],
    cwd: `${repoRoot}/apps/server`,
    healthUrl: `${origin.replace(/\/+$/, "")}/api/health`,
  };
};

interface SupervisorOptions {
  readonly command: ReadonlyArray<string>;
  readonly cwd: string;
  readonly healthUrl: string;
  readonly watchDirs?: readonly string[];
}

export interface SupervisedServer {
  readonly stop: () => void;
}

const isHealthy = (url: string): Promise<boolean> =>
  fetch(url, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })
    .then((response) => response.ok)
    .catch(() => false);

const killGroup = (child: Bun.Subprocess) => {
  if (process.platform === "win32") {
    if (child.exitCode === null) child.kill();
    return;
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) throw error;
  }
};

/** Runs the dev server and restarts it with capped backoff whenever it dies or stops answering. */
export const superviseDevServer = (options: SupervisorOptions): SupervisedServer => {
  let stopped = false;
  let attempt = 0;
  let child: Bun.Subprocess | null = null;

  let reload = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watchers = options.watchDirs?.map((dir) =>
    watch(dir, { recursive: true }, () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        reload = true;
        if (child !== null) killGroup(child);
      }, 150);
    }),
  );

  const run = async () => {
    while (!stopped) {
      const current = Bun.spawn([...options.command], {
        cwd: options.cwd,
        env:
          process.platform === "win32"
            ? { ...process.env, SCUTTLE_EXIT_ON_STDIN_EOF: "1" }
            : process.env,
        stdin: process.platform === "win32" ? "pipe" : "ignore",
        stdout: "inherit",
        stderr: "inherit",
        detached: process.platform !== "win32",
      });
      child = current;

      let state = initialProbeState(Date.now());
      let reason = "";
      while (!stopped && reason === "") {
        await Promise.race([Bun.sleep(PROBE_INTERVAL_MS), current.exited]);
        if (stopped) return;
        const probe: Probe =
          current.exitCode !== null || current.signalCode !== null
            ? { exited: true }
            : { exited: false, healthy: await isHealthy(options.healthUrl) };
        const verdict = judge(state, probe, Date.now());
        if (verdict.kind === "restart") reason = verdict.reason;
        else {
          state = verdict.state;
          if (verdict.resetBackoff) attempt = 0;
        }
      }

      if (stopped) return;
      killGroup(current);
      await current.exited;
      child = null;
      if (reload) {
        reload = false;
        continue;
      }

      const delay = restartDelayMs(attempt);
      attempt += 1;
      process.stderr.write(`[dev] Restarting the Scuttle server in ${delay}ms: ${reason}.\n`);
      await Bun.sleep(delay);
    }
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    for (const watcher of watchers ?? []) watcher.close();
    if (child !== null) killGroup(child);
  };
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, stop);
  process.on("exit", stop);
  void run();

  return { stop };
};
