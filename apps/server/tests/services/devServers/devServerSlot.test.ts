import { afterEach, describe, expect, it } from "bun:test";
import type { WorktreeSlot } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import type {
  ExitInfo,
  SpawnShellInput,
} from "../../../src/services/devServers/devServerProcess.ts";
import { createDevServerRuntime } from "../../../src/services/devServers/devServerRuntime.ts";
import { makeDevServerStore } from "../../../src/services/devServers/devServerStore.ts";
import { makeMemoryDb } from "../../support/memoryDb.ts";
import { useTempRoot } from "../../support/tempRoot.ts";

const temp = useTempRoot("scuttle-dev-slot-");
const shutdowns: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(shutdowns.splice(0).map((shutdown) => shutdown()));
});

const slotOf = (slot: number, name: string): WorktreeSlot => ({
  slot,
  port: 20_000 + slot * 20,
  portCount: 20,
  path: temp.path(name),
  workspaceName: name,
  rootPath: temp.path("main"),
  projectId: ProjectId.make("p"),
});

/** Checkouts `main`, `a` (slot 1) and `b` (slot 2). A fake server listens on $PORT, or on the port its command names. "claims" only says so. */
const boot = () => {
  for (const name of ["main", "a", "b"]) temp.write(`${name}/.git`, "gitdir: elsewhere\n");
  const slots = [slotOf(1, "a"), slotOf(2, "b")];
  const listening = new Set<number>();
  const spawned: SpawnShellInput[] = [];
  const runtime = createDevServerRuntime({
    baseEnv: {},
    publish: () => {},
    store: makeDevServerStore(makeMemoryDb().db),
    findHost: async (port) => (listening.has(port) ? "127.0.0.1" : null),
    findSlot: (cwd) => slots.find(({ path }) => cwd === path) ?? null,
    now: Date.now,
    spawn: async (input) => {
      spawned.push(input);
      const port = Number(/--port (\d+)/.exec(input.command)?.[1] ?? input.env.PORT);
      let finish: (info: ExitInfo) => void = () => {};
      const exited = new Promise<ExitInfo>((resolve) => {
        finish = resolve;
      });
      let alive = true;
      const listens = !input.command.startsWith("claims");
      if (listens) listening.add(port);
      input.onData("stdout", `Local: http://localhost:${port}\n`);
      return {
        pid: spawned.length,
        exited,
        outputClosed: Promise.resolve(),
        signalGroup: () => {
          alive = false;
          if (listens) listening.delete(port);
          finish({ exitCode: null, signal: "SIGTERM" });
        },
        groupAlive: () => alive,
      };
    },
    options: {
      maxServers: 12,
      readyTimeoutMs: 5_000,
      stopGraceMs: 100,
      startWaitMs: 100,
      portWaitMs: 0,
      restartPolicy: { delaysMs: [], stableAfterMs: 60_000 },
    },
  });
  shutdowns.push(runtime.stopAll);
  const start = (name: string, command: string, port?: number) =>
    runtime.start({ command, cwd: temp.path(name), ...(port === undefined ? {} : { port }) });
  return { runtime, start, listening, spawned };
};

describe("dev servers in worktrees", () => {
  it("gives each worktree its own port and tells the command its slot", async () => {
    const { start, spawned } = boot();
    const a = await start("a", "serve");
    const b = await start("b", "serve");
    expect([a, b]).toMatchObject([{ server: { port: 20_020 } }, { server: { port: 20_040 } }]);
    expect(b).toMatchObject({ reused: false, server: { status: "running" } });
    expect(b.server.notice ?? null).toBeNull();
    expect(spawned[1]?.env).toMatchObject({
      PORT: "20040",
      SCUTTLE_SLOT: "2",
      SCUTTLE_PORT: "20040",
      SCUTTLE_WORKSPACE_NAME: "b",
    });
  });

  it("picks the next free port for a second server, and reuses the first", async () => {
    const { start, listening } = boot();
    listening.add(20_021);
    const first = await start("a", "serve");
    expect(await start("a", "other")).toMatchObject({ server: { port: 20_022 } });
    expect(await start("a", "serve")).toMatchObject({
      reused: true,
      server: { id: first.server.id },
    });
  });

  it("uses the port the folder's env files name", async () => {
    const { start } = boot();
    temp.write("a/.env", "PORT=20025\n");
    temp.write("b/.env", "PORT=3000\n");
    expect(await start("a", "serve")).toMatchObject({ server: { port: 20_025 } });
    expect(await start("b", "serve")).toMatchObject({ server: { port: 20_040 } });
  });

  it("warns when a server ignores its port", async () => {
    const { start } = boot();
    const { server } = await start("a", "vite --port 5173");
    expect(server).toMatchObject({ status: "running", port: 5_173 });
    expect(server.notice).toContain("port 5173, not on 20020");
    expect(server.notice).toContain("--strictPort");
  });

  it("never hands one worktree another's server", async () => {
    const { start, spawned } = boot();
    await start("a", "serve");
    await expect(start("b", "serve", 20_020)).rejects.toThrow("another checkout");
    await expect(start("main", "serve", 20_020)).rejects.toThrow("Pick another port");
    expect(spawned).toHaveLength(1);
  });

  it("refuses a port that something unknown already uses, unless it is the worktree's own", async () => {
    const { start, listening } = boot();
    listening.add(3_000);
    listening.add(20_025);
    await expect(start("a", "serve", 3_000)).rejects.toThrow("may serve another checkout");
    expect((await start("a", "serve", 20_025)).server.origin).toBe("external");
    expect((await start("main", "serve", 3_000)).server.origin).toBe("external");
  });

  it("does not call a server ready because another checkout answers on its port", async () => {
    const { runtime, start } = boot();
    const other = await start("a", "serve");
    const { server } = await start("b", "claims --port 20020");
    expect(server.status).toBe("starting");
    expect(server.notice).toContain(`another checkout, ${temp.path("a")}`);
    expect(await runtime.get(other.server.id)).toMatchObject({ status: "running", port: 20_020 });
  });

  it("leaves folders outside worktrees as they were", async () => {
    const { start, spawned } = boot();
    const { server } = await start("main", "serve --port 5173");
    expect(server).toMatchObject({ port: 5_173 });
    expect(server.notice ?? null).toBeNull();
    expect(spawned[0]?.env).not.toHaveProperty("SCUTTLE_SLOT");
    expect(spawned[0]?.env).not.toHaveProperty("PORT");
  });
});
