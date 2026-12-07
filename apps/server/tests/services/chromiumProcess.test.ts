import { afterEach, describe, expect, test } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  findOrphanedBrowserTrees,
  type ProcessEntry,
  reapOrphanedChromium,
} from "../../src/services/browser/chromiumProcess.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    NodeFS.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const makeTempDir = (prefix: string) => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

const browser = (
  pid: number,
  ppid: number,
  profile: string,
  extra: string[] = [],
): ProcessEntry => ({
  pid,
  ppid,
  comm: "chrome",
  args: ["/opt/chrome", `--user-data-dir=/tmp/${profile}`, ...extra],
});

const server = (pid: number, comm = "bun"): ProcessEntry => ({ pid, ppid: 1, comm, args: [comm] });

const deadPid = async () => {
  const child = Bun.spawn([process.execPath, "-e", "0"]);
  await child.exited;
  return child.pid;
};

describe("findOrphanedBrowserTrees", () => {
  test("keeps a browser whose launching server is still its parent", () => {
    const table = [server(100), browser(200, 100, "scuttle-cdp-100-0123abcd")];

    expect(findOrphanedBrowserTrees(table)).toEqual([]);
  });

  test("reaps the whole tree of a browser whose server died", () => {
    const table = [
      browser(200, 1, "scuttle-cdp-100-0123abcd"),
      { pid: 201, ppid: 200, comm: "chrome", args: ["/opt/chrome", "--type=zygote"] },
      { pid: 202, ppid: 201, comm: "chrome", args: ["/opt/chrome", "--type=renderer"] },
    ];

    expect(findOrphanedBrowserTrees(table)).toEqual([
      { profileDir: "/tmp/scuttle-cdp-100-0123abcd", pids: [200, 201, 202] },
    ]);
  });

  test("judges profiles from older builds by their parent process", () => {
    const table = [
      server(100),
      server(300, "systemd"),
      browser(200, 100, "scuttle-cdp-0123abcd"),
      browser(400, 300, "scuttle-cdp-89abcdef"),
      browser(500, 999, "scuttle-cdp-deadbeef"),
    ];

    expect(findOrphanedBrowserTrees(table).map((tree) => tree.pids[0])).toEqual([400, 500]);
  });

  test("reads the space-joined command line Chromium rewrites and reaps its crash handler", () => {
    const table = [
      {
        pid: 200,
        ppid: 1,
        comm: "chrome",
        args: [
          "/opt/chrome --headless=new --user-data-dir=/tmp/scuttle-cdp-100-0123abcd --no-first-run",
        ],
      },
      {
        pid: 300,
        ppid: 1,
        comm: "chrome_crashpad",
        args: ["/opt/chrome_crashpad_handler", "--database=/tmp/scuttle-cdp-100-0123abcd/Crashpad"],
      },
      {
        pid: 201,
        ppid: 200,
        comm: "chrome",
        args: ["/opt/chrome --type=zygote --user-data-dir=/tmp/scuttle-cdp-100-0123abcd"],
      },
    ];

    expect(findOrphanedBrowserTrees(table)).toEqual([
      { profileDir: "/tmp/scuttle-cdp-100-0123abcd", pids: [200, 201, 300] },
    ]);
  });

  test("ignores Chromium processes that Scuttle did not start", () => {
    const table = [
      browser(200, 1, "some-other-profile"),
      browser(201, 1, "scuttle-cdp-1-0123abcd", ["--type=gpu-process"]),
    ];

    expect(findOrphanedBrowserTrees(table)).toEqual([]);
  });
});

describe("reapOrphanedChromium", () => {
  test("removes stale profiles from dead servers and keeps live ones", async () => {
    const procRoot = makeTempDir("scuttle-fake-proc-");
    const profileRoot = makeTempDir("scuttle-profiles-");
    const stale = `scuttle-cdp-${await deadPid()}-0123abcd`;
    const live = `scuttle-cdp-${process.pid}-89abcdef`;

    for (const name of [stale, live, "scuttle-cdp-legacy00", "unrelated"]) {
      NodeFS.mkdirSync(NodePath.join(profileRoot, name));
    }

    const result = reapOrphanedChromium({ procRoot, profileRoot });

    expect(result).toEqual({ killed: 0, removedProfiles: 2 });
    expect(NodeFS.readdirSync(profileRoot).sort()).toEqual([live, "unrelated"]);
  });
});
