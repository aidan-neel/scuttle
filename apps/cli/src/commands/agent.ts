import { join } from "node:path";

import { serverMismatch } from "../cloud.ts";
import { readCreds, removeFile, scuttleHome } from "../creds.ts";
import { type CliDeps, say, warn } from "../deps.ts";
import { readFileSync, writeFileSync } from "node:fs";

export async function agentCommand(
  deps: CliDeps,
  action: string | undefined,
  options: { server?: string | undefined; localUrl?: string | undefined },
): Promise<number> {
  const pidFile = join(scuttleHome(deps), "agent.pid");
  const pid = readPid(pidFile);
  const running = pid !== null && isAlive(deps, pid);

  if (action === "status") {
    say(deps, running ? `Agent running (pid ${pid}). Log: ${logPath(deps)}` : "Agent not running.");

    return running ? 0 : 1;
  }

  if (action === "stop") return stopAgent(deps, pidFile, running ? pid : null);

  if (action === "start") return startAgent(deps, pidFile, running ? pid : null, options);

  warn(deps, "Usage: scuttle agent <start|stop|status>");

  return 2;
}

const logPath = (deps: CliDeps): string => join(scuttleHome(deps), "agent.log");

function startAgent(
  deps: CliDeps,
  pidFile: string,
  runningPid: number | null,
  options: { server?: string | undefined; localUrl?: string | undefined },
): number {
  if (runningPid !== null) {
    say(deps, `Agent already running (pid ${runningPid}).`);

    return 0;
  }

  const state = readCreds(deps);

  if (state.kind !== "ok") {
    warn(deps, "Not paired. Run `scuttle pair` first.");

    return 1;
  }

  const mismatch = serverMismatch(deps, options.server, state.creds);

  if (mismatch !== null) {
    warn(deps, mismatch);

    return 2;
  }

  const args = ["connect"];

  if (options.server) args.push("--server", options.server);
  if (options.localUrl) args.push("--local-url", options.localUrl);

  try {
    const pid = deps.spawnDetached([...deps.selfCommand, ...args], logPath(deps));

    writeFileSync(pidFile, `${pid}\n`, { mode: 0o600 });
    say(deps, `✓ Agent started (pid ${pid}). Log: ${logPath(deps)}`);

    return 0;
  } catch (error) {
    warn(
      deps,
      `Could not start the agent: ${error instanceof Error ? error.message : String(error)}`,
    );

    return 1;
  }
}

function stopAgent(deps: CliDeps, pidFile: string, runningPid: number | null): number {
  removeFile(pidFile);

  if (runningPid === null) {
    say(deps, "Agent not running.");

    return 0;
  }

  try {
    deps.kill(runningPid, "SIGTERM");
  } catch (error) {
    warn(
      deps,
      `Could not stop pid ${runningPid}: ${error instanceof Error ? error.message : String(error)}`,
    );

    return 1;
  }

  say(deps, `✓ Agent stopped (pid ${runningPid}).`);

  return 0;
}

function readPid(pidFile: string): number | null {
  try {
    const pid = Number.parseInt(readFileSync(pidFile, "utf8").trim(), 10);

    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function isAlive(deps: CliDeps, pid: number): boolean {
  try {
    deps.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
}
