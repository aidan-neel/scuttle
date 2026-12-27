import { afterEach, describe, expect, it } from "bun:test";
import type { DevServerSnapshot } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import { finishedOwners } from "../../../src/services/devServers/devServerLifetime.ts";
import type {
  ExitInfo,
  SpawnShellInput,
} from "../../../src/services/devServers/devServerProcess.ts";
import { createDevServerRuntime } from "../../../src/services/devServers/devServerRuntime.ts";
import { makeDevServerStore } from "../../../src/services/devServers/devServerStore.ts";
import { makeMemoryDb } from "../../support/memoryDb.ts";
import { insertHistoryProject, insertHistoryThread } from "../../support/threadHistoryFixtures.ts";
import { waitUntil } from "../../support/wait.ts";

const PORT = 5180;
const WORKER = ThreadId.make("thread-worker");
const OTHER = ThreadId.make("thread-other");
const LATER = "2999-01-01T00:00:00.000Z";
const STABLE_MS = 60_000;

const shutdowns: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(shutdowns.splice(0).map((shutdown) => shutdown()));
});

const makeDb = () => {
  const { db } = makeMemoryDb();
  insertHistoryProject(db, "p", "P");
  for (const id of [WORKER, OTHER]) {
    insertHistoryThread(db, { id, projectId: "p", title: id, updatedAt: "2026-12-01T00:00:00Z" });
  }
  return db;
};

/** A Scuttle over `db` whose dev servers are fakes that listen on PORT until they exit. */
const boot = (db = makeDb()) => {
  const listening = new Set<number>();
  const processes: Array<{
    readonly input: SpawnShellInput;
    readonly exit: (info: ExitInfo) => void;
  }> = [];
  const clock = { nowMs: Date.parse("2026-12-23T00:00:00.000Z") };
  const store = makeDevServerStore(db);
  const runtime = createDevServerRuntime({
    baseEnv: {},
    publish: () => {},
    store,
    findHost: async (port) => (listening.has(port) ? "127.0.0.1" : null),
    now: () => clock.nowMs,
    spawn: async (input) => {
      let alive = true;
      let finish: (info: ExitInfo) => void = () => {};
      const exited = new Promise<ExitInfo>((resolve) => {
        finish = resolve;
      });
      const exit = (info: ExitInfo) => {
        alive = false;
        listening.delete(PORT);
        finish(info);
      };
      processes.push({ input, exit });
      if (!input.command.startsWith("broken")) {
        listening.add(PORT);
        input.onData("stdout", `Local: http://localhost:${PORT}\n`);
      }
      return {
        pid: processes.length,
        exited,
        outputClosed: Promise.resolve(),
        signalGroup: () => alive && exit({ exitCode: null, signal: "SIGTERM" }),
        groupAlive: () => alive,
      };
    },
    options: {
      maxServers: 12,
      readyTimeoutMs: 5_000,
      stopGraceMs: 100,
      startWaitMs: 100,
      portWaitMs: 0,
      restartPolicy: { delaysMs: [0, 0], stableAfterMs: STABLE_MS },
    },
  });
  shutdowns.push(runtime.stopAll);

  const start = (threadId: ThreadId | undefined, command = "serve") =>
    runtime.start({ command, cwd: process.cwd(), ...(threadId ? { threadId } : {}) });
  const only = async (): Promise<DevServerSnapshot> => {
    const [server] = await runtime.list();
    if (server === undefined) throw new Error("No dev server is listed.");
    return server;
  };
  const crash = async () => {
    const spawned = processes.length;
    const running = processes[spawned - 1];
    if (running === undefined) throw new Error("Nothing was spawned.");
    running.input.onData("stderr", "boom\n");
    running.exit({ exitCode: 1, signal: null });
    await waitUntil(async () => {
      const { status } = await only();
      return status === "crashed" || (status === "running" && processes.length > spawned);
    });
  };

  return {
    runtime,
    store,
    listening,
    processes,
    clock,
    start,
    only,
    crash,
    restore: () => runtime.restore((owners) => finishedOwners(db, owners)),
  };
};

describe("dev server crash restarts", () => {
  it("starts a crashed server again and says why, with its last output", async () => {
    const scuttle = boot();
    const { server } = await scuttle.start(WORKER);
    await scuttle.crash();

    const after = await scuttle.only();
    expect(after).toMatchObject({ id: server.id, status: "running" });
    expect(after.notice).toContain("restart 1 of 2");
    expect(after.notice).toContain("boom");
  });

  it("gives up after its restarts are spent, and does not start it on the next boot", async () => {
    const scuttle = boot();
    await scuttle.start(WORKER);
    for (let crash = 0; crash < 3; crash += 1) await scuttle.crash();

    const after = await scuttle.only();
    expect(after.status).toBe("crashed");
    expect(after.status === "crashed" && after.error).toContain("Still crashing after 2 restarts");
    expect(scuttle.processes).toHaveLength(3);
    expect(scuttle.store.list()).toEqual([]);
  });

  it("earns its restarts back by staying up", async () => {
    const scuttle = boot();
    await scuttle.start(WORKER);
    for (let crash = 0; crash < 4; crash += 1) {
      scuttle.clock.nowMs += STABLE_MS;
      await scuttle.crash();
    }

    expect((await scuttle.only()).status).toBe("running");
  });

  it("does not retry a command that never came up", async () => {
    const scuttle = boot();
    await scuttle.start(WORKER, "broken");
    await scuttle.crash();

    expect((await scuttle.only()).status).toBe("crashed");
    expect(scuttle.processes).toHaveLength(1);
  });
});

describe("restarting by hand", () => {
  it("does not wait for the old port when the caller never asked for one", async () => {
    const scuttle = boot();
    const { server } = await scuttle.start(WORKER);
    await scuttle.runtime.stop(server.id);
    scuttle.listening.add(PORT);

    expect((await scuttle.runtime.restart(server.id)).status).toBe("running");
  });
});

describe("dev servers across a Scuttle restart", () => {
  it("starts the same server again on the same url", async () => {
    const db = makeDb();
    const before = boot(db);
    const { server } = await before.start(WORKER);
    await before.runtime.stopAll();

    const after = boot(db);
    after.restore();
    await waitUntil(async () => (await after.only()).status === "running");

    expect(await after.only()).toMatchObject({
      id: server.id,
      threadId: WORKER,
      url: `http://127.0.0.1:${PORT}`,
    });
  });

  it("reports a port another program took, and leaves that program alone", async () => {
    const db = makeDb();
    const before = boot(db);
    await before.start(WORKER);
    await before.runtime.stopAll();

    const after = boot(db);
    after.listening.add(PORT);
    after.restore();
    await waitUntil(async () => (await after.only()).status === "crashed");

    const server = await after.only();
    expect(server.status === "crashed" && server.error).toContain(`Port ${PORT} is in use`);
    expect(after.processes).toEqual([]);
    expect(after.listening.has(PORT)).toBe(true);
  });

  it("leaves stopped servers, and those of archived threads, stopped", async () => {
    const db = makeDb();
    const before = boot(db);
    const { server } = await before.start(WORKER);
    await before.runtime.stop(server.id);
    await before.start(WORKER);
    await before.runtime.stopAll();
    expect(before.store.list()).toHaveLength(1);
    db.query("UPDATE threads SET archived_at = ? WHERE id = ?").run(LATER, WORKER);

    const after = boot(db);
    after.restore();

    expect(await after.runtime.list()).toEqual([]);
    expect(after.store.list()).toEqual([]);
  });
});

describe("dev server lifetime", () => {
  it("stops when its thread finishes", async () => {
    const scuttle = boot();
    await scuttle.start(WORKER);
    await scuttle.runtime.release({ threadId: WORKER, at: LATER });

    expect((await scuttle.only()).status).toBe("stopped");
    expect(scuttle.listening.size).toBe(0);
  });

  it("stays up for another thread that reused it, until that one finishes too", async () => {
    const scuttle = boot();
    await scuttle.start(WORKER);
    expect((await scuttle.start(OTHER)).reused).toBe(true);

    await scuttle.runtime.release({ threadId: WORKER, at: LATER });
    expect((await scuttle.only()).status).toBe("running");
    await scuttle.runtime.release({ threadId: OTHER, at: LATER });
    expect((await scuttle.only()).status).toBe("stopped");
  });

  it("stays up when the user started or reused it outside a thread", async () => {
    const scuttle = boot();
    await scuttle.start(WORKER);
    await scuttle.start(undefined);
    await scuttle.runtime.release({ threadId: WORKER, at: null });

    expect((await scuttle.only()).status).toBe("running");
  });

  it("ignores news of a finish older than the start", async () => {
    const scuttle = boot();
    await scuttle.start(WORKER);
    await scuttle.runtime.release({ threadId: WORKER, at: "2026-12-01T00:00:00.000Z" });

    expect((await scuttle.only()).status).toBe("running");
  });
});
