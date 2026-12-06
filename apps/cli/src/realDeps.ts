import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { basename, dirname, join } from "node:path";

import { omitUndefined } from "@scuttle/shared/object";

import type { CliDeps, RunningServer, ServeRequest } from "./deps.ts";
import { embeddedSkills, embeddedSkillsId, embeddedWebAssets } from "./embedded.ts";
import { installSkills } from "./skills.ts";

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
    cwd: process.cwd(),
    webUiEmbedded: embeddedWebAssets.size > 0,
    startServer,
    openUrl,
  };
}

async function startServer(request: ServeRequest): Promise<RunningServer> {
  const { defaultAstackModelsPath, startScuttleServer } = await import("@scuttle/server/server");
  const skillsRoot = installSkills(request.stateDir, embeddedSkills, embeddedSkillsId);

  return startScuttleServer(
    {
      host: request.host,
      port: request.port,
      dbPath: join(request.stateDir, "state.sqlite"),
      dataDir: request.stateDir,
      seedCwdProject: request.seedCwdProject,
      version: VERSION,
      astackModelsPath: defaultAstackModelsPath(),
      ...omitUndefined({ skillsRoot }),
    },
    { embeddedWebAssets },
  );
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
