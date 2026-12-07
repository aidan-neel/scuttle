import * as NodeNet from "node:net";
import * as Effect from "effect/Effect";
import type { DeviceCommandResult, DeviceCommandRunner } from "./DeviceHost.ts";

const DEFAULT_TIMEOUT_MS = 60_000;
const KILL_GRACE_MS = 2_000;

export type DeviceEnvironment = Readonly<Record<string, string | undefined>>;

const definedEnv = (env: DeviceEnvironment): Record<string, string> => {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) if (value !== undefined) result[key] = value;
  return result;
};

const spawnFailure = (error: unknown): DeviceCommandResult => ({
  stdout: "",
  stderr: error instanceof Error ? error.message : String(error),
  code: 127,
});

const collect = async (
  proc: Bun.Subprocess<Uint8Array | "ignore", "pipe", "pipe">,
  timeoutMs: number,
): Promise<DeviceCommandResult> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<DeviceCommandResult>((resolve) => {
    timer = setTimeout(() => {
      proc.kill();
      setTimeout(() => proc.kill("SIGKILL"), KILL_GRACE_MS).unref();
      resolve({ stdout: "", stderr: `Timed out after ${timeoutMs} ms.`, code: 124 });
    }, timeoutMs);
  });
  const completed = Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]).then(([stdout, stderr, code]) => ({ stdout, stderr, code }));
  const result = await Promise.race([completed, deadline]);
  clearTimeout(timer);

  return result;
};

/** Runs a command without a shell; arguments are passed through exactly. */
export const makeLocalRunner =
  (env: DeviceEnvironment, cwd?: string): DeviceCommandRunner =>
  (command, args, options) =>
    Effect.suspend(() => {
      let proc: Bun.Subprocess<Uint8Array | "ignore", "pipe", "pipe">;
      try {
        proc = Bun.spawn([command, ...args], {
          ...(cwd === undefined ? {} : { cwd }),
          stdin: options?.stdin === undefined ? "ignore" : new TextEncoder().encode(options.stdin),
          stdout: "pipe",
          stderr: "pipe",
          env: definedEnv(env),
          windowsHide: true,
        });
      } catch (error) {
        return Effect.succeed(spawnFailure(error));
      }

      return Effect.promise(() =>
        collect(proc, options?.timeoutMs ?? DEFAULT_TIMEOUT_MS).catch(spawnFailure),
      ).pipe(Effect.onInterrupt(() => Effect.sync(() => proc.kill("SIGKILL"))));
    });

export const reserveLoopbackPort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = NodeNet.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      server.close(() => (port > 0 ? resolve(port) : reject(new Error("No port was assigned."))));
    });
  });

export const httpAnswers = async (url: string, token?: string): Promise<boolean> => {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(2_000),
      ...(token === undefined ? {} : { headers: { authorization: `Bearer ${token}` } }),
    });
    await response.body?.cancel();

    return response.ok;
  } catch {
    return false;
  }
};

export const waitForHttp = async (
  url: string,
  timeoutMs: number,
  stillRunning: () => boolean = () => true,
): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && stillRunning()) {
    if (await httpAnswers(url)) return true;
    await Bun.sleep(200);
  }

  return false;
};

export const isProcessAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
