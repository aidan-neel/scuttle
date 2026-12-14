import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export const CHROMIUM_PROFILE_ROOT = process.platform === "win32" ? NodeOS.tmpdir() : "/tmp";
const PROFILE_PREFIX = "scuttle-cdp-";
const OWNED_PROFILE_RE = /^scuttle-cdp-(\d+)-[0-9a-f]{8}$/;
const LEGACY_PROFILE_RE = /^scuttle-cdp-[0-9a-f]{8}$/;
const USER_DATA_DIR_RE = /(?:^|\s)--user-data-dir=(\S+)/;
const CHROMIUM_BINARY_RE =
  /^(?:chrome|chromium|chromium-browser|google-chrome(?:-stable)?|msedge|microsoft-edge|headless_shell|chrome-headless-shell)$/;
const CHROMIUM_HELPER_RE = /^chrome_crashpad_handler$/;

export interface ProcessEntry {
  readonly pid: number;
  readonly ppid: number;
  readonly uid: number;
  readonly startTime: number;
  readonly comm: string;
  readonly args: ReadonlyArray<string>;
}

export interface BrowserTree {
  readonly profileDir: string;
  readonly processes: ReadonlyArray<{ readonly pid: number; readonly startTime: number }>;
}

export const chromiumProfileDir = (ownerPid: number, root = CHROMIUM_PROFILE_ROOT): string =>
  NodePath.join(root, `${PROFILE_PREFIX}${ownerPid}-${crypto.randomUUID().slice(0, 8)}`);

const isScuttleProfileName = (name: string) =>
  OWNED_PROFILE_RE.test(name) || LEGACY_PROFILE_RE.test(name);

// Chromium rewrites its argv into one space-joined string, so match flags in the joined text.
const commandLineOf = (entry: ProcessEntry) => entry.args.join(" ");

const executableOf = (entry: ProcessEntry) =>
  NodePath.basename(commandLineOf(entry).split(/\s/, 1)[0] ?? "");

const isChromiumBinary = (entry: ProcessEntry) =>
  CHROMIUM_BINARY_RE.test(executableOf(entry)) || CHROMIUM_BINARY_RE.test(entry.comm);

const profileDirOf = (entry: ProcessEntry): string | null => {
  const match = USER_DATA_DIR_RE.exec(commandLineOf(entry));
  if (match?.[1] === undefined) return null;

  return isScuttleProfileName(NodePath.basename(match[1])) ? match[1] : null;
};

const ownerPidOf = (profileDir: string): number | null => {
  const match = OWNED_PROFILE_RE.exec(NodePath.basename(profileDir));

  return match?.[1] === undefined ? null : Number.parseInt(match[1], 10);
};

const looksLikeScuttleServer = (entry: ProcessEntry | undefined) =>
  entry !== undefined && /bun|scuttle/i.test(entry.comm);

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const mentionsProfile = (entry: ProcessEntry, profileDir: string) =>
  new RegExp(`(?:^|[\\s=])${escapeRegExp(profileDir)}(?:$|[\\s/])`).test(commandLineOf(entry));

// The owner pid in the profile name may since have been reused, so the owner only counts as
// alive when it is still a Scuttle server that started before the browser did.
const isOrphaned = (
  browser: ProcessEntry,
  profileDir: string,
  byPid: Map<number, ProcessEntry>,
) => {
  const ownerPid = ownerPidOf(profileDir);
  if (ownerPid === null) return !looksLikeScuttleServer(byPid.get(browser.ppid));

  const owner = byPid.get(ownerPid);
  if (owner === undefined || !looksLikeScuttleServer(owner)) return true;

  return owner.startTime > browser.startTime;
};

export const findOrphanedBrowserTrees = (
  processes: ReadonlyArray<ProcessEntry>,
  uid: number,
): ReadonlyArray<BrowserTree> => {
  const byPid = new Map(processes.map((entry) => [entry.pid, entry]));
  const childrenOf = new Map<number, ProcessEntry[]>();

  for (const entry of processes) {
    childrenOf.set(entry.ppid, [...(childrenOf.get(entry.ppid) ?? []), entry]);
  }

  const treeOf = (root: ProcessEntry, profileDir: string) => {
    const members = [root];

    for (let index = 0; index < members.length; index += 1) {
      members.push(...(childrenOf.get(members[index]!.pid) ?? []));
    }

    const memberPids = new Set(members.map((entry) => entry.pid));
    const helpers = processes.filter(
      (entry) =>
        !memberPids.has(entry.pid) &&
        entry.uid === uid &&
        (isChromiumBinary(entry) || CHROMIUM_HELPER_RE.test(executableOf(entry))) &&
        mentionsProfile(entry, profileDir),
    );

    return [...members, ...helpers].map(({ pid, startTime }) => ({ pid, startTime }));
  };

  return processes.flatMap((entry) => {
    if (entry.uid !== uid || !isChromiumBinary(entry)) return [];

    const profileDir = profileDirOf(entry);
    if (profileDir === null || /(?:^|\s)--type=/.test(commandLineOf(entry))) return [];

    return isOrphaned(entry, profileDir, byPid)
      ? [{ profileDir, processes: treeOf(entry, profileDir) }]
      : [];
  });
};

const readStat = (procRoot: string, pid: string) => {
  const stat = NodeFS.readFileSync(NodePath.join(procRoot, pid, "stat"), "utf8");
  const closeParen = stat.lastIndexOf(")");
  const fields = stat.slice(closeParen + 2).split(" ");

  return {
    comm: stat.slice(stat.indexOf("(") + 1, closeParen),
    ppid: Number.parseInt(fields[1] ?? "", 10),
    startTime: Number.parseInt(fields[19] ?? "", 10),
  };
};

export const readProcessTable = (procRoot = "/proc"): ReadonlyArray<ProcessEntry> =>
  NodeFS.readdirSync(procRoot).flatMap((name) => {
    if (!/^\d+$/.test(name)) return [];

    try {
      const { comm, ppid, startTime } = readStat(procRoot, name);
      const { uid } = NodeFS.statSync(NodePath.join(procRoot, name));
      const args = NodeFS.readFileSync(NodePath.join(procRoot, name, "cmdline"), "utf8")
        .split("\0")
        .filter((arg) => arg.length > 0);

      return [{ pid: Number.parseInt(name, 10), ppid, uid, startTime, comm, args }];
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

const killIfUnchanged = (procRoot: string, pid: number, startTime: number) => {
  try {
    if (readStat(procRoot, String(pid)).startTime !== startTime) return false;

    process.kill(pid, "SIGKILL");
    return true;
  } catch {
    return false;
  }
};

const removeStaleProfiles = (root: string, processes: ReadonlyArray<ProcessEntry>, uid: number) => {
  const inUse = new Set(processes.flatMap((entry) => profileDirOf(entry) ?? []));
  let removed = 0;

  for (const name of NodeFS.readdirSync(root)) {
    if (!isScuttleProfileName(name)) continue;

    const dir = NodePath.join(root, name);
    const ownerPid = ownerPidOf(dir);
    if (inUse.has(dir) || (ownerPid !== null && isLive(ownerPid))) continue;

    try {
      const stat = NodeFS.lstatSync(dir);
      if (!stat.isDirectory() || stat.uid !== uid) continue;

      NodeFS.rmSync(dir, { recursive: true, force: true });
      removed += 1;
    } catch {}
  }

  return removed;
};

export const reapOrphanedChromium = (options?: {
  readonly procRoot?: string;
  readonly profileRoot?: string;
}): { readonly killed: number; readonly removedProfiles: number } => {
  if (process.platform !== "linux" && options?.procRoot === undefined)
    return { killed: 0, removedProfiles: 0 };

  const procRoot = options?.procRoot ?? "/proc";
  const uid = process.getuid?.() ?? -1;
  let processes: ReadonlyArray<ProcessEntry>;

  try {
    processes = readProcessTable(procRoot);
  } catch {
    return { killed: 0, removedProfiles: 0 };
  }

  const orphans = findOrphanedBrowserTrees(processes, uid);
  const killed = orphans
    .flatMap((tree) => tree.processes)
    .filter(({ pid, startTime }) => killIfUnchanged(procRoot, pid, startTime)).length;

  const orphanProfiles = new Set(orphans.map((tree) => tree.profileDir));
  const live = processes.filter((entry) => !orphanProfiles.has(profileDirOf(entry) ?? ""));
  let removedProfiles = 0;

  try {
    removedProfiles = removeStaleProfiles(options?.profileRoot ?? CHROMIUM_PROFILE_ROOT, live, uid);
  } catch {}

  return { killed, removedProfiles };
};
