import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import { runCommand } from "../gitForge/processRunner.ts";

export const MISSING_SHELL_MESSAGE =
  process.platform === "win32"
    ? "Worktree setup scripts run in a POSIX shell, and Scuttle found no sh.exe on PATH or in your Git installation. Install Git for Windows from https://gitforwindows.org, then run the setup script again."
    : "Worktree setup scripts run in a POSIX shell, and Scuttle found no sh on PATH.";

// `usr/bin` first: `bin/sh.exe` only launches it, so killing that one leaves the shell running.
const GIT_SHELLS = ["usr/bin/sh.exe", "bin/sh.exe"];

/** The shell bundled with the Git for Windows install that holds `gitExecPath`. */
export const findGitShell = (gitExecPath: string): string | null => {
  for (let dir = NodePath.resolve(gitExecPath); ; dir = NodePath.dirname(dir)) {
    const shell = GIT_SHELLS.map((path) => NodePath.join(dir, path)).find(NodeFS.existsSync);
    if (shell !== undefined) return shell;
    if (NodePath.dirname(dir) === dir) return null;
  }
};

/**
 * The `sh` that runs setup scripts, or null when there is none. Git for Windows leaves its shell
 * off PATH by default, so on Windows this also looks inside the Git install.
 */
export const findPosixShell = Effect.fn("posixShell.find")(function* () {
  const onPath = Bun.which("sh", { PATH: process.env.PATH ?? "" });
  if (onPath !== null || process.platform !== "win32") return onPath;

  const execPath = yield* runCommand(["git", "--exec-path"]);
  return execPath.exitCode === 0 ? findGitShell(execPath.stdout.trim()) : null;
});
