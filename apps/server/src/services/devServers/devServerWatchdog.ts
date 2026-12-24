import { spawn } from "node:child_process";
import { dirname } from "node:path";

const ORPHAN_GRACE_MS = 1_500;

/**
 * Runs one dev server and dies with Scuttle. The command arrives as a JSON line on stdin, and stdin
 * then stays open: it closes when Scuttle exits for any reason, even a hard kill, and the watchdog
 * stops the whole process tree. A later Scuttle therefore never has to find or kill a leftover.
 */
const WATCHDOG_SCRIPT = `
const { spawn, spawnSync } = require("node:child_process");
const { constants } = require("node:os");
const windows = process.platform === "win32";
let input = "";
let child = null;
let orphaned = false;

const signalOwnGroup = (signal) => {
  try { process.kill(-process.pid, signal); } catch {}
};
const finish = (code) => {
  if (orphaned && !windows) signalOwnGroup("SIGKILL");
  process.exit(code);
};
const start = ({ command, cwd, env }) => {
  const stdio = ["ignore", "inherit", "inherit"];
  child = windows
    ? spawn("cmd.exe", ["/d", "/s", "/c", command], { cwd, env, stdio, windowsHide: true, windowsVerbatimArguments: true })
    : spawn("sh", ["-c", command], { cwd, env, stdio });
  child.once("error", (error) => {
    process.stderr.write("Could not start the command: " + error.message + "\\n");
    finish(127);
  });
  child.once("exit", (code, signal) => finish(code ?? 128 + (constants.signals[signal] ?? 0)));
};
const stopOrphan = () => {
  orphaned = true;
  if (child === null || child.pid === undefined) return finish(1);
  if (windows) {
    spawnSync("taskkill", ["/T", "/F", "/PID", String(child.pid)], { stdio: "ignore", windowsHide: true });
    return finish(1);
  }
  signalOwnGroup("SIGTERM");
  setTimeout(() => finish(1), ${ORPHAN_GRACE_MS});
};

process.on("SIGTERM", () => {});
process.stdin.setEncoding("utf8");
process.stdin.on("data", (text) => {
  if (child !== null) return;
  input += text;
  if (input.includes("\\n")) start(JSON.parse(input));
});
process.stdin.once("end", stopOrphan);
process.stdin.once("error", stopOrphan);
`;

export interface WatchedCommand {
  readonly command: string;
  readonly cwd: string;
  readonly env: Record<string, string | undefined>;
}

/** On Unix the watchdog leads the process group its command runs in, so signalling that group stops both. */
export const spawnWatched = (watched: WatchedCommand) => {
  const child = spawn(process.execPath, ["-e", WATCHDOG_SCRIPT], {
    // Bun loads .env and bunfig.toml from its working directory, so keep it out of the project.
    cwd: dirname(process.execPath),
    env: { ...process.env, BUN_BE_BUN: "1" },
    stdio: ["pipe", "pipe", "pipe"],
    detached: true,
    windowsHide: true,
  });
  // A watchdog that died already reports itself through its exit, so a broken pipe adds nothing.
  child.stdin.on("error", () => {});
  child.stdin.write(`${JSON.stringify(watched)}\n`);

  return child;
};
