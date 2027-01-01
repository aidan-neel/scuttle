import type { BigIntStats } from "node:fs";
import * as NodeFS from "node:fs/promises";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import { commandFailure, runCommand } from "../gitForge/processRunner.ts";

const hasCode = (error: unknown, codes: ReadonlyArray<string>) =>
  error instanceof Error && "code" in error && codes.includes(String(error.code));

/** Null when the process exited or closed the file after it was listed. */
const unlessGone = <A>(read: Promise<A>): Promise<A | null> =>
  read.catch((error: unknown) => {
    if (hasCode(error, ["ENOENT", "ESRCH"])) return null;
    throw error;
  });

const hasDescriptorFor = async (pid: string, name: string, file: BigIntStats) => {
  for (const descriptor of (await unlessGone(NodeFS.readdir(`/proc/${pid}/fd`))) ?? []) {
    const link = `/proc/${pid}/fd/${descriptor}`;
    const target = await unlessGone(NodeFS.readlink(link));
    if (target === null || NodePath.basename(target) !== name) continue;
    const open = await unlessGone(NodeFS.stat(link, { bigint: true }));
    if (open?.ino === file.ino && open.dev === file.dev) return true;
  }
  return false;
};

/** The name and state letter in `/proc/<pid>/stat`, whose name may hold spaces and parentheses. */
const readProcess = async (pid: string) => {
  const stat = await unlessGone(NodeFS.readFile(`/proc/${pid}/stat`, "utf8"));
  if (stat === null) return null;
  const nameEnd = stat.lastIndexOf(")");
  return { name: stat.slice(stat.indexOf("(") + 1, nameEnd), state: stat.charAt(nameEnd + 2) };
};

const isDeadState = (state: string) => state === "Z" || state === "X" || state === "x";

const isLiveHiddenGit = async (pid: string): Promise<boolean> => {
  const owner = await readProcess(pid);
  // Zombie and dead processes have closed their files, but Linux still hides /proc/<pid>/fd.
  return owner !== null && !isDeadState(owner.state) && owner.name.startsWith("git");
};

const mayHoldFile = async (
  pid: string,
  name: string,
  file: BigIntStats,
  retried = false,
): Promise<boolean> => {
  try {
    return await hasDescriptorFor(pid, name, file);
  } catch (error) {
    // Other users' processes, and a few of our own such as ssh-agent, hide their open files.
    if (!hasCode(error, ["EACCES", "EPERM"])) throw error;
    if (!(await isLiveHiddenGit(pid))) return false;
    // Mid-exit clears mm before state switches to Z/X, hiding /proc/<pid>/fd briefly.
    if (retried) return true;
    await Bun.sleep(25);
    return mayHoldFile(pid, name, file, true);
  }
};

const isOpenOnLinux = async (path: string): Promise<boolean> => {
  const file = await NodeFS.stat(path, { bigint: true });
  const pids = (await NodeFS.readdir("/proc")).filter((entry) => /^\d+$/.test(entry));
  const held = await Promise.all(
    pids.map((pid) => mayHoldFile(pid, NodePath.basename(path), file)),
  );
  return held.includes(true);
};

const isOpenOnMac = Effect.fn("openFileCheck.isOpenOnMac")(function* (path: string) {
  const result = yield* runCommand(["/usr/sbin/lsof", "-t", "--", path]);
  if (result.stdout.trim().length > 0) return true;
  // lsof also exits with 1 when nothing has the file open, but then it prints no error.
  if (result.exitCode === 1 && result.stderr.trim().length === 0) return false;
  return yield* Effect.fail(new Error(commandFailure(result, "lsof failed")));
});

/**
 * Whether a process has git's lock file at `path` open. An unreadable git process counts as one
 * that does. Fails when this system cannot answer.
 */
export const isLockOpen = (path: string): Effect.Effect<boolean, Error> => {
  switch (process.platform) {
    case "linux":
      return Effect.tryPromise({
        try: () => isOpenOnLinux(path),
        catch: (cause) => new Error("Could not read the open files in /proc.", { cause }),
      });
    case "darwin":
      return isOpenOnMac(path);
    case "win32":
      // Git for Windows creates locks without FILE_SHARE_DELETE, so removing an open one fails.
      return Effect.succeed(false);
    default:
      return Effect.fail(new Error(`Open files cannot be checked on ${process.platform}.`));
  }
};
