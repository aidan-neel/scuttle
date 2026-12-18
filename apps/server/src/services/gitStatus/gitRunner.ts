import { runCommand } from "../gitForge/processRunner.ts";

export const runGit = (cwd: string, args: ReadonlyArray<string>, timeoutMs?: number) =>
  runCommand(["git", ...args], { cwd, ...(timeoutMs !== undefined ? { timeoutMs } : {}) });
