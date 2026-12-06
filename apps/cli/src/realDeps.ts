import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { basename, dirname } from "node:path";

import type { CliDeps } from "./deps.ts";

declare const __SCUTTLE_VERSION__: string | undefined;

const VERSION = typeof __SCUTTLE_VERSION__ === "string" ? __SCUTTLE_VERSION__ : "0.0.0-dev";

const runsUnderBun = (): boolean => /^bun(\.exe)?$/.test(basename(process.execPath));

export function realDeps(signal: AbortSignal): CliDeps {
  return {
    fetch,
    env: process.env,
    homeDir: homedir(),
    stdout: (text) => void process.stdout.write(text),
    stderr: (text) => void process.stderr.write(text),
    sleep: (ms, abort) =>
      new Promise((resolve) => {
        if (abort.aborted) return resolve();

        const timer = setTimeout(done, ms);

        function done() {
          clearTimeout(timer);
          abort.removeEventListener("abort", done);
          resolve();
        }

        abort.addEventListener("abort", done, { once: true });
      }),
    now: Date.now,
    hostname: hostname(),
    platform: process.platform,
    arch: process.arch,
    version: VERSION,
    selfCommand: runsUnderBun() ? [process.execPath, Bun.main] : [process.execPath],
    signal,
    spawnDetached,
    kill: (pid, sig) => void process.kill(pid, sig),
  };
}

function spawnDetached(command: readonly string[], logFile: string): number {
  mkdirSync(dirname(logFile), { recursive: true, mode: 0o700 });

  const log = openSync(logFile, "a", 0o600);

  try {
    const [file, ...args] = command;
    const child = spawn(file ?? "", args, { detached: true, stdio: ["ignore", log, log] });

    if (child.pid === undefined) throw new Error("the process did not start");

    child.unref();

    return child.pid;
  } finally {
    closeSync(log);
  }
}
