import { ABORTED_RUN_WAIT_MS, terminateProcess } from "./processTermination.ts";
import { killProcessTree } from "./processTree.ts";
import { resolveSpawnTarget } from "./windowsSpawn.ts";

const OUTPUT_CAP_BYTES = 64 * 1024;
const DRAIN_GRACE_MS = 500;

export interface LoginProcess {
  readonly pid: number;
  readonly exited: Promise<number>;
  readonly output: () => string;
  readonly writeLine: (line: string) => void;
  readonly terminate: () => Promise<void>;
}

const appendCapped = (current: string, chunk: string): string => {
  const next = current + chunk;
  return next.length > OUTPUT_CAP_BYTES ? next.slice(next.length - OUTPUT_CAP_BYTES) : next;
};

const drain = async (
  stream: ReadableStream<Uint8Array> | null,
  onChunk: (text: string) => void,
): Promise<void> => {
  if (stream === null) return;
  const decoder = new TextDecoder();
  try {
    for await (const chunk of stream) onChunk(decoder.decode(chunk, { stream: true }));
  } catch {
    // The stream closes when the process is killed.
  }
};

export const spawnLoginProcess = (options: {
  readonly executable: string;
  readonly args: ReadonlyArray<string>;
  readonly env: Record<string, string>;
  readonly onOutput: () => void;
}): LoginProcess => {
  const target = resolveSpawnTarget(options.executable, options.args);
  const proc = Bun.spawn([target.command, ...target.args], {
    env: options.env,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    windowsHide: true,
    detached: process.platform !== "win32",
  });
  let buffer = "";
  let hasExited = false;
  const onChunk = (text: string) => {
    buffer = appendCapped(buffer, text);
    options.onOutput();
  };
  const drained = Promise.all([drain(proc.stdout, onChunk), drain(proc.stderr, onChunk)]);
  const exited = proc.exited.then(async (code) => {
    hasExited = true;
    await Promise.race([drained, Bun.sleep(DRAIN_GRACE_MS)]);
    return code;
  });

  return {
    pid: proc.pid,
    exited,
    output: () => buffer,
    writeLine: (line) => {
      if (hasExited) throw new Error("The sign-in process already exited.");
      proc.stdin.write(`${line}\n`);
      Promise.resolve(proc.stdin.flush()).catch(() => undefined);
    },
    terminate: async () => {
      killProcessTree(proc, "SIGTERM");
      await Promise.race([proc.exited, Bun.sleep(ABORTED_RUN_WAIT_MS)]);
      killProcessTree(proc, "SIGKILL");
    },
  };
};

export const runCliWithStdin = async (
  executable: string,
  args: ReadonlyArray<string>,
  env: Record<string, string>,
  stdinText: string,
  timeoutMs: number,
): Promise<{ readonly ok: boolean; readonly output: string }> => {
  let output = "";
  const target = resolveSpawnTarget(executable, args);
  const proc = Bun.spawn([target.command, ...target.args], {
    env,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    windowsHide: true,
  });
  const timer = setTimeout(() => terminateProcess(proc), timeoutMs);
  try {
    proc.stdin.write(`${stdinText}\n`);
    await proc.stdin.end();
    const [code] = await Promise.all([
      proc.exited,
      drain(proc.stdout, (text) => (output = appendCapped(output, text))),
      drain(proc.stderr, (text) => (output = appendCapped(output, text))),
    ]);
    return { ok: code === 0, output };
  } catch {
    return { ok: false, output };
  } finally {
    clearTimeout(timer);
  }
};
