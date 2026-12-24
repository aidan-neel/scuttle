import { afterEach, describe, expect, test } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  findOrphanedBrowserTrees,
  type ProcessEntry,
  reapOrphanedChromium,
} from "../../src/services/browser/chromiumProcess.ts";
import { removeDir } from "../support/removeDir.ts";

const UID = 1000;
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    removeDir(tempDirs.pop()!);
  }
});

const makeTempDir = (prefix: string) => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

const entry = (pid: number, ppid: number, comm: string, args: string[], startTime = 500) => ({
  pid,
  ppid,
  uid: UID,
  startTime,
  comm,
  args,
});

const browser = (pid: number, ppid: number, profile: string, extra: string[] = []): ProcessEntry =>
  entry(pid, ppid, "chrome", ["/opt/chrome", `--user-data-dir=/tmp/${profile}`, ...extra]);

const server = (pid: number, comm = "bun", startTime = 100): ProcessEntry =>
  entry(pid, 1, comm, [comm], startTime);

const rootPids = (table: ReadonlyArray<ProcessEntry>) =>
  findOrphanedBrowserTrees(table, UID).map((tree) => tree.processes[0]?.pid);

const deadPid = async () => {
  const child = Bun.spawn([process.execPath, "-e", "0"]);
  await child.exited;
  return child.pid;
};

describe("findOrphanedBrowserTrees", () => {
  test("keeps a browser whose launching server is still running", () => {
    const table = [server(100), browser(200, 100, "scuttle-cdp-100-0123abcd")];

    expect(findOrphanedBrowserTrees(table, UID)).toEqual([]);
  });

  test("reaps the whole tree of a browser whose server died", () => {
    const table = [
      browser(200, 1, "scuttle-cdp-100-0123abcd"),
      entry(201, 200, "chrome", ["/opt/chrome", "--type=zygote"], 501),
      entry(202, 201, "chrome", ["/opt/chrome", "--type=renderer"], 502),
    ];

    expect(findOrphanedBrowserTrees(table, UID)).toEqual([
      {
        profileDir: "/tmp/scuttle-cdp-100-0123abcd",
        processes: [
          { pid: 200, startTime: 500 },
          { pid: 201, startTime: 501 },
          { pid: 202, startTime: 502 },
        ],
      },
    ]);
  });

  test("treats a browser as orphaned when its owner pid now belongs to another process", () => {
    const table = [
      server(100, "bun", 900),
      server(101, "python3"),
      browser(200, 1, "scuttle-cdp-100-0123abcd"),
      browser(300, 1, "scuttle-cdp-101-89abcdef"),
    ];

    expect(rootPids(table)).toEqual([200, 300]);
  });

  test("judges profiles from older builds by their parent process", () => {
    const table = [
      server(100),
      server(300, "systemd"),
      browser(200, 100, "scuttle-cdp-0123abcd"),
      browser(400, 300, "scuttle-cdp-89abcdef"),
      browser(500, 999, "scuttle-cdp-deadbeef"),
    ];

    expect(rootPids(table)).toEqual([400, 500]);
  });

  test("reads the space-joined command line Chromium rewrites and reaps its crash handler", () => {
    const profile = "/tmp/scuttle-cdp-100-0123abcd";
    const table = [
      entry(200, 1, "chrome", [
        `/opt/chrome --headless=new --user-data-dir=${profile} --no-first-run`,
      ]),
      entry(300, 1, "chrome_crashpad", [
        "/opt/chrome_crashpad_handler",
        `--database=${profile}/Crashpad`,
      ]),
      entry(201, 200, "chrome", [`/opt/chrome --type=zygote --user-data-dir=${profile}`]),
    ];

    expect(findOrphanedBrowserTrees(table, UID)[0]?.processes.map(({ pid }) => pid)).toEqual([
      200, 201, 300,
    ]);
  });

  test("never reaps processes that only mention a Scuttle profile", () => {
    const profile = "/tmp/scuttle-cdp-100-0123abcd";
    const table = [
      browser(200, 1, "scuttle-cdp-100-0123abcd"),
      entry(300, 1, "tar", ["tar", "-czf", "backup.tgz", profile]),
      entry(301, 1, "chrome", ["/opt/chrome", `--user-data-dir=${profile}-backup`]),
      entry(302, 1, "node", ["node", `--user-data-dir=/tmp/scuttle-cdp-7-0123abcd`]),
    ];

    expect(findOrphanedBrowserTrees(table, UID)[0]?.processes.map(({ pid }) => pid)).toEqual([200]);
  });

  test("ignores browsers Scuttle did not start or that another user owns", () => {
    const table = [
      browser(200, 1, "some-other-profile"),
      browser(201, 1, "scuttle-cdp-backup"),
      browser(202, 1, "scuttle-cdp-1-0123abcd", ["--type=gpu-process"]),
      { ...browser(203, 1, "scuttle-cdp-1-89abcdef"), uid: UID + 1 },
    ];

    expect(findOrphanedBrowserTrees(table, UID)).toEqual([]);
  });
});

// The reaper reads /proc and only acts on Linux.
describe.skipIf(process.platform === "win32")("reapOrphanedChromium", () => {
  test("removes only stale Scuttle profile directories this user owns", async () => {
    const procRoot = makeTempDir("scuttle-fake-proc-");
    const profileRoot = makeTempDir("scuttle-profiles-");
    const outside = makeTempDir("scuttle-outside-");
    const dead = await deadPid();
    const stale = `scuttle-cdp-${dead}-0123abcd`;
    const link = `scuttle-cdp-${dead}-feedface`;
    const file = `scuttle-cdp-${dead}-cafebabe`;
    const live = `scuttle-cdp-${process.pid}-89abcdef`;
    const kept = [live, link, file, "scuttle-cdp-backup", "unrelated"];

    for (const name of [stale, "scuttle-cdp-0badf00d", live, "scuttle-cdp-backup", "unrelated"]) {
      NodeFS.mkdirSync(NodePath.join(profileRoot, name));
    }
    NodeFS.symlinkSync(outside, NodePath.join(profileRoot, link));
    NodeFS.writeFileSync(NodePath.join(profileRoot, file), "");

    const result = reapOrphanedChromium({ procRoot, profileRoot });

    expect(result).toEqual({ killed: 0, removedProfiles: 2 });
    expect(NodeFS.readdirSync(profileRoot).sort()).toEqual(kept.sort());
    expect(NodeFS.existsSync(outside)).toBe(true);
  });
});
