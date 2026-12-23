import * as Net from "node:net";
import { probePort } from "./portProbe.ts";

export interface SshHandle {
  readonly pid: number | undefined;
  readonly kill: (signal: "SIGTERM" | "SIGKILL") => void;
  readonly exited: Promise<number>;
  readonly stderr: () => string;
}

export type SpawnSsh = (args: ReadonlyArray<string>) => SshHandle;

const STDERR_LIMIT = 8_192;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export const spawnSshProcess: SpawnSsh = (args) => {
  const proc = Bun.spawn(["ssh", ...args], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "pipe",
    windowsHide: true,
  });
  let stderr = "";
  const drained = (async () => {
    const decoder = new TextDecoder();

    for await (const chunk of proc.stderr) {
      if (stderr.length < STDERR_LIMIT) stderr += decoder.decode(chunk, { stream: true });
    }
  })().catch(() => undefined);

  return {
    pid: proc.pid,
    kill: (signal) => proc.kill(signal),
    exited: Promise.all([proc.exited, drained]).then(([code]) => code),
    stderr: () => stderr.slice(0, STDERR_LIMIT),
  };
};

export const terminateSsh = async (handle: SshHandle, graceMs = 2_000): Promise<void> => {
  handle.kill("SIGTERM");

  const exitedInTime = await Promise.race([
    handle.exited.then(() => true),
    sleep(graceMs).then(() => false),
  ]);
  if (!exitedInTime) handle.kill("SIGKILL");
};

/** Binds 127.0.0.1:`port` (0 for any) to learn whether it is free, then releases it. */
export const reserveLocalPort = (port = 0): Promise<number | null> =>
  new Promise((resolve) => {
    const server = Net.createServer();

    server.once("error", () => resolve(null));
    server.listen(port, "127.0.0.1", () => {
      const address = server.address();
      const bound = typeof address === "object" && address !== null ? address.port : null;
      server.close(() => resolve(bound));
    });
  });

export const waitForLoopbackPort = async (
  port: number,
  timeoutMs: number,
  shouldStop: () => boolean,
): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline && !shouldStop()) {
    if (await probePort(port)) return true;
    await sleep(100);
  }

  return false;
};
