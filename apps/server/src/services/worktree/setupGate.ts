import { makeSubprocessGate } from "../gitStatus/concurrency.ts";

/**
 * Windows has no copy-on-write clone, so every worktree there runs a full package install, and
 * several at once stall the whole machine on NTFS and antivirus scans.
 */
export const setupConcurrency = (platform: NodeJS.Platform): number =>
  platform === "win32" ? 1 : 2;

/** Limits how many package installs and setup scripts new worktrees run at a time. */
export const worktreeSetupGate = makeSubprocessGate(setupConcurrency(process.platform));
