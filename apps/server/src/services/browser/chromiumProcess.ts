import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export const CHROMIUM_PROFILE_ROOT = "/tmp";
const PROFILE_PREFIX = "scuttle-cdp-";
const OWNED_PROFILE_RE = /^scuttle-cdp-(\d+)-[0-9a-f]{8}$/;
const USER_DATA_DIR_RE = /(?:^|\s)--user-data-dir=(\S+)/;

export interface ProcessEntry {
  readonly pid: number;
  readonly ppid: number;
  readonly comm: string;
  readonly args: ReadonlyArray<string>;
}

export const chromiumProfileDir = (ownerPid: number, root = CHROMIUM_PROFILE_ROOT): string =>
  NodePath.join(root, `${PROFILE_PREFIX}${ownerPid}-${crypto.randomUUID().slice(0, 8)}`);

// Chromium rewrites its argv into one space-joined string, so match flags in the joined text.
const commandLineOf = (entry: ProcessEntry) => entry.args.join(" ");

const profileDirOf = (entry: ProcessEntry): string | null => {
  const match = USER_DATA_DIR_RE.exec(commandLineOf(entry));
  if (match?.[1] === undefined) return null;

  return NodePath.basename(match[1]).startsWith(PROFILE_PREFIX) ? match[1] : null;
};

const ownerPidOf = (profileDir: string): number | null => {
  const match = OWNED_PROFILE_RE.exec(NodePath.basename(profileDir));

  return match?.[1] === undefined ? null : Number.parseInt(match[1], 10);
};

const looksLikeScuttleServer = (entry: ProcessEntry | undefined) =>
  entry !== undefined && /bun|scuttle/i.test(entry.comm);

// A browser is orphaned once the server that launched it is gone. Profiles named by
// older builds carry no owner pid, so those fall back to checking the parent process.
export const findOrphanedBrowserTrees = (
  processes: ReadonlyArray<ProcessEntry>,
): ReadonlyArray<{ readonly profileDir: string; readonly pids: ReadonlyArray<number> }> => {
  const byPid = new Map(processes.map((entry) => [entry.pid, entry]));
  const childrenOf = new Map<number, number[]>();

  for (const entry of processes) {
    childrenOf.set(entry.ppid, [...(childrenOf.get(entry.ppid) ?? []), entry.pid]);
  }

  const treeOf = (root: number, profileDir: string) => {
    const pids = [root];

    for (let index = 0; index < pids.length; index += 1) {
      pids.push(...(childrenOf.get(pids[index]!) ?? []));
    }

    const helpers = processes
      .filter((entry) => !pids.includes(entry.pid) && commandLineOf(entry).includes(profileDir))
      .map((entry) => entry.pid);

    return [...pids, ...helpers];
  };

  return processes.flatMap((entry) => {
    const profileDir = profileDirOf(entry);
    if (profileDir === null || /(?:^|\s)--type=/.test(commandLineOf(entry))) return [];

    const ownerPid = ownerPidOf(profileDir);
    const orphaned =
      ownerPid === null ? !looksLikeScuttleServer(byPid.get(entry.ppid)) : entry.ppid !== ownerPid;

    return orphaned ? [{ profileDir, pids: treeOf(entry.pid, profileDir) }] : [];
  });
};

export const readProcessTable = (procRoot = "/proc"): ReadonlyArray<ProcessEntry> =>
  NodeFS.readdirSync(procRoot).flatMap((name) => {
    if (!/^\d+$/.test(name)) return [];

    try {
      const stat = NodeFS.readFileSync(NodePath.join(procRoot, name, "stat"), "utf8");
      const closeParen = stat.lastIndexOf(")");
      const ppid = Number.parseInt(stat.slice(closeParen + 2).split(" ")[1] ?? "", 10);
      const comm = stat.slice(stat.indexOf("(") + 1, closeParen);
      const args = NodeFS.readFileSync(NodePath.join(procRoot, name, "cmdline"), "utf8")
        .split("\0")
        .filter((arg) => arg.length > 0);

      return [{ pid: Number.parseInt(name, 10), ppid, comm, args }];
    } catch {
      return [];
    }
  });

const isLive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const removeStaleProfiles = (root: string, processes: ReadonlyArray<ProcessEntry>) => {
  const inUse = new Set(processes.flatMap((entry) => profileDirOf(entry) ?? []));
  let removed = 0;

  for (const name of NodeFS.readdirSync(root)) {
    if (!name.startsWith(PROFILE_PREFIX)) continue;

    const dir = NodePath.join(root, name);
    const ownerPid = ownerPidOf(dir);
    if (inUse.has(dir) || (ownerPid !== null && isLive(ownerPid))) continue;

    NodeFS.rmSync(dir, { recursive: true, force: true });
    removed += 1;
  }

  return removed;
};

export const reapOrphanedChromium = (options?: {
  readonly procRoot?: string;
  readonly profileRoot?: string;
}): { readonly killed: number; readonly removedProfiles: number } => {
  if (process.platform !== "linux") return { killed: 0, removedProfiles: 0 };

  try {
    const processes = readProcessTable(options?.procRoot);
    let killed = 0;

    const orphans = findOrphanedBrowserTrees(processes);

    for (const tree of orphans) {
      for (const pid of tree.pids) {
        try {
          process.kill(pid, "SIGKILL");
          killed += 1;
        } catch {}
      }
    }

    const orphanProfiles = new Set(orphans.map((tree) => tree.profileDir));
    const live = processes.filter((entry) => !orphanProfiles.has(profileDirOf(entry) ?? ""));
    const removedProfiles = removeStaleProfiles(
      options?.profileRoot ?? CHROMIUM_PROFILE_ROOT,
      live,
    );

    return { killed, removedProfiles };
  } catch {
    return { killed: 0, removedProfiles: 0 };
  }
};
