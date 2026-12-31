import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync } from "node:fs";
import { homedir, hostname, userInfo } from "node:os";
import { basename, dirname, join } from "node:path";

import { omitUndefined } from "@scuttle/shared/object";

import type { CliDeps, ExecResult, RunningServer, ServeCallbacks, ServeRequest } from "./deps.ts";
import { embeddedSkills, embeddedSkillsId, embeddedWebAssets } from "./embedded.ts";
import { installSkills } from "./skills.ts";

declare const __SCUTTLE_VERSION__: string | undefined;

const VERSION = typeof __SCUTTLE_VERSION__ === "string" ? __SCUTTLE_VERSION__ : "0.0.0-dev";

const EXEC_TIMEOUT_MS = 20_000;

const runsUnderBun = (): boolean => /^bun(\.exe)?$/.test(basename(process.execPath));

export function realDeps(signal: AbortSignal): CliDeps {
  return {
    fetch,
    env: process.env,
    homeDir: homedir(),
    stdin: process.stdin,
    stdout: (text) => void process.stdout.write(text),
    interactive: process.stdout.isTTY === true,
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
    random: Math.random,
    hostname: hostname(),
    username: currentUsername(),
    uid: process.getuid?.() ?? -1,
    platform: process.platform,
    arch: process.arch,
    version: VERSION,
    selfCommand: runsUnderBun() ? [process.execPath, Bun.main] : [process.execPath],
    signal,
    spawnDetached,
    kill: (pid, sig) => void process.kill(pid, sig),
    exec,
    cwd: process.cwd(),
    webUiEmbedded: embeddedWebAssets.size > 0,
    startServer,
    openUrl,
  };
}

async function startServer(
  request: ServeRequest,
  callbacks?: ServeCallbacks,
): Promise<RunningServer> {
  const { startScuttleServer } = await import("@scuttle/server/server");
  const skillsRoot = installSkills(request.stateDir, embeddedSkills, embeddedSkillsId);
  const cliBinaryPath = runsUnderBun() ? undefined : process.execPath;

  const server = await startScuttleServer(
    {
      host: request.host,
      port: request.port,
      dbPath: join(request.stateDir, "state.sqlite"),
      dataDir: request.stateDir,
      seedCwdProject: request.seedCwdProject,
      version: VERSION,
      ...omitUndefined({ skillsRoot }),
    },
    {
      embeddedWebAssets,
      ...omitUndefined({
        cliBinaryPath,
        onBinaryUpdated: callbacks?.onBinaryUpdated,
      }),
    },
  );

  return {
    port: server.port,
    authToken: server.authToken,
    handlesHeartbeats: true,
    isBusy: server.isBusy,
    stop: server.stop,
  };
}

function openUrl(url: string): Promise<boolean> {
  const opener = process.platform === "darwin" ? "open" : "xdg-open";

  return new Promise((done) => {
    const child = spawn(opener, [url], { detached: true, stdio: "ignore" });

    child.once("error", () => done(false));
    child.once("spawn", () => {
      child.unref();
      done(true);
    });
  });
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

function currentUsername(): string {
  try {
    return userInfo().username;
  } catch {
    return process.env.USER ?? process.env.LOGNAME ?? "";
  }
}

async function exec(command: readonly string[]): Promise<ExecResult> {
  try {
    const child = Bun.spawn([...command], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout: EXEC_TIMEOUT_MS,
    });
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);

    return { code, stdout, stderr };
  } catch (error) {
    return {
      code: 127,
      stdout: "",
      stderr: error instanceof Error ? error.message : String(error),
    };
  }
}
