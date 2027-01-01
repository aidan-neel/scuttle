import type { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import { processStartTime } from "../../src/providers/providerTree.ts";
import { recoverIndexLock } from "../../src/services/agent/workerIndexLock.ts";
import { recordOwnedWorktree } from "../../src/services/worktree/worktreeSettings.ts";
import { gitSync } from "../support/gitRepo.ts";
import { makeMemoryDb } from "../support/memoryDb.ts";
import { IS_WINDOWS } from "../support/platform.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { waitUntil } from "../support/wait.ts";

const SERVER_STARTED_AT = Date.UTC(2026, 0, 1, 12);
const MINUTE_MS = 60_000;
const WORKER = ThreadId.make("11111111-1111-4111-8111-111111111111");
const PEER = ThreadId.make("22222222-2222-4222-8222-222222222222");

describe("recoverIndexLock", () => {
  const temp = useTempDirs();
  let db: Database;
  let repo: string;
  let worktree: string;
  let lock: string;
  let spawned: Bun.Subprocess[];

  beforeEach(() => {
    ({ db } = makeMemoryDb());
    const made = temp.gitRepo("scuttle-index-lock-");
    repo = made.repo;
    worktree = NodePath.join(made.root, "worker");
    gitSync(repo, "worktree", "add", "-q", "-b", "worker", worktree);
    recordOwnedWorktree(db, worktree, "project", { branch: "worker", startSha: "" });
    lock = NodePath.join(repo, ".git", "worktrees", "worker", "index.lock");
    spawned = [];
  });
  afterEach(async () => {
    for (const proc of spawned) proc.kill("SIGKILL");
    await Promise.all(spawned.map((proc) => proc.exited));
    db.close();
  });

  const setTime = (path: string, ms: number) => NodeFS.utimesSync(path, ms / 1000, ms / 1000);
  const leaveLock = (path = lock, content = "", ms = SERVER_STARTED_AT - MINUTE_MS) => {
    NodeFS.writeFileSync(path, content);
    setTime(path, ms);
  };
  const recover = async (
    checks: Parameters<typeof recoverIndexLock>[2] = {},
    thread: Partial<Parameters<typeof recoverIndexLock>[1]> = {},
  ): Promise<string> => {
    const logs: string[] = [];
    const logger = Logger.make(({ message }) => {
      logs.push(String(message));
    });
    await Effect.runPromise(
      recoverIndexLock(
        db,
        { id: WORKER, runtime: "worktree", cwd: worktree, ...thread },
        { serverStartedAt: SERVER_STARTED_AT, ...checks },
      ).pipe(Effect.provide(Logger.layer([logger]))),
    );
    return logs.join("\n");
  };
  const commit = () => {
    NodeFS.writeFileSync(NodePath.join(worktree, "work.txt"), "work\n");
    gitSync(worktree, "add", "work.txt");
    gitSync(worktree, "commit", "-qm", "work");
  };
  const recordForeignProcess = async (threadId: string) => {
    const server = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], {
      stdio: ["ignore", "ignore", "ignore"],
      windowsHide: true,
    });
    spawned.push(server);
    const startedAt = await processStartTime(server.pid);
    db.query("INSERT INTO provider_processes VALUES (?, ?, ?, ?, ?)").run(
      server.pid,
      startedAt,
      threadId,
      server.pid,
      startedAt,
    );
  };

  it("removes an orphaned lock so the worker can commit again", async () => {
    leaveLock();
    expect(commit).toThrow("index.lock");

    expect(await recover()).toContain("Removed orphaned");

    expect(NodeFS.existsSync(lock)).toBe(false);
    commit();
    expect(gitSync(worktree, "log", "-1", "--format=%s")).toBe("work");
  });

  it("says nothing when there is no lock", async () => {
    expect(await recover()).toBe("");
  });

  it("keeps a lock made after this server started", async () => {
    leaveLock(lock, "", SERVER_STARTED_AT);
    expect(await recover()).toContain("newer than this server");
    expect(NodeFS.existsSync(lock)).toBe(true);
  });

  it("keeps a lock with content", async () => {
    leaveLock(lock, "DIRC");
    expect(await recover()).toContain("not an empty file");
    expect(NodeFS.readFileSync(lock, "utf8")).toBe("DIRC");
  });

  it.each([
    ["touched", () => setTime(lock, SERVER_STARTED_AT - 1000)],
    ["written", () => leaveLock(lock, "DIRC")],
    [
      "replaced",
      () => {
        leaveLock(`${lock}.new`);
        NodeFS.renameSync(`${lock}.new`, lock);
      },
    ],
  ])("keeps a lock that is %s between the checks", async (_, change) => {
    leaveLock();
    const isLockOpen = () =>
      Effect.sync(() => {
        change();
        return false;
      });
    expect(await recover({ isLockOpen })).toContain("changed while Scuttle checked it");
    expect(NodeFS.existsSync(lock)).toBe(true);
  });

  it("keeps a lock in a local worker's checkout", async () => {
    const mainLock = NodePath.join(repo, ".git", "index.lock");
    leaveLock(mainLock);
    expect(await recover({}, { runtime: "local", cwd: repo })).toContain("not in a worktree");
    expect(NodeFS.existsSync(mainLock)).toBe(true);
  });

  it("keeps a lock in the main checkout even if it is recorded as a worktree", async () => {
    const mainLock = NodePath.join(repo, ".git", "index.lock");
    recordOwnedWorktree(db, repo, "project", { branch: "main", startSha: "" });
    leaveLock(mainLock);
    expect(await recover({}, { cwd: repo })).toContain("not in a worktree");
    expect(NodeFS.existsSync(mainLock)).toBe(true);
  });

  it("keeps a lock in a worktree the user made", async () => {
    db.run("DELETE FROM scuttle_worktrees");
    leaveLock();
    expect(await recover()).toContain("not in a worktree");
    expect(NodeFS.existsSync(lock)).toBe(true);
  });

  it("keeps the lock while the worker's earlier process is not confirmed ended", async () => {
    leaveLock();
    await recordForeignProcess(WORKER);
    expect(await recover()).toContain("earlier turn may still be running");
    expect(NodeFS.existsSync(lock)).toBe(true);
  });

  it("keeps the lock while a worker sharing the worktree may still run", async () => {
    leaveLock();
    db.query(
      `INSERT INTO threads (id, project_id, project_name, title, runtime, branch, cwd, worktree_path, provider_id, provider_kind, model, status_json, created_at, updated_at)
       VALUES (?, 'project', 'project', 'Peer', 'worktree', 'worker', ?2, ?2, 'claude', 'claude', 'm', '{}', '', '')`,
    ).run(PEER, worktree);
    await recordForeignProcess(PEER);
    expect(await recover()).toContain("earlier turn may still be running");
    expect(NodeFS.existsSync(lock)).toBe(true);
  });

  it("keeps an old empty lock that a running git still holds", async () => {
    const go = NodePath.join(repo, "go").replaceAll("\\", "/");
    gitSync(repo, "config", "filter.slow.clean", `while [ ! -e '${go}' ]; do sleep 0.1; done; cat`);
    NodeFS.writeFileSync(NodePath.join(worktree, ".gitattributes"), "*.slow filter=slow\n");
    NodeFS.writeFileSync(NodePath.join(worktree, "a.slow"), "a\n");
    const add = Bun.spawn(["git", "add", "a.slow"], {
      cwd: worktree,
      stdio: ["ignore", "ignore", "ignore"],
    });
    try {
      await waitUntil(() => NodeFS.existsSync(lock));
      setTime(lock, SERVER_STARTED_AT - MINUTE_MS);
      expect(NodeFS.statSync(lock).size).toBe(0);

      const log = await recover();

      expect(log).toContain(IS_WINDOWS ? "Could not check" : "a process has it open");
      expect(NodeFS.existsSync(lock)).toBe(true);
    } finally {
      NodeFS.writeFileSync(go, "");
    }
    expect(await add.exited).toBe(0);
    expect(gitSync(worktree, "diff", "--cached", "--name-only")).toBe("a.slow");
  });

  it.skipIf(process.platform !== "linux")("clears a lock next to a zombie git", async () => {
    leaveLock();
    const parent = Bun.spawn(["sh", "-c", "git --version & echo $!; exec sleep 30"], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    spawned.push(parent);
    const { value } = await parent.stdout.getReader().read();
    const pid = new TextDecoder().decode(value).match(/^\d+$/m)?.[0];
    await waitUntil(() => NodeFS.readFileSync(`/proc/${pid}/stat`, "utf8").includes("(git) Z"));

    expect(await recover()).toContain("Removed orphaned");
    expect(NodeFS.existsSync(lock)).toBe(false);
  });

  it("keeps the lock and reports it when the open-file check fails", async () => {
    leaveLock();
    const isLockOpen = () => Effect.fail(new Error("no /proc"));
    expect(await recover({ isLockOpen })).toContain("Could not check");
    expect(NodeFS.existsSync(lock)).toBe(true);
  });
});
