import { afterEach, describe, expect, it } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DevServerSnapshot, ServerPushEvent } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { SqliteDatabase } from "../../../src/persistence/Sqlite.ts";
import * as EventBus from "../../../src/services/EventBus.ts";
import {
  DevServerService,
  layer as devServerLayer,
  type DevServerServiceOptions,
} from "../../../src/services/devServers/DevServerService.ts";
import { probePort } from "../../../src/services/devServers/portProbe.ts";
import { makeMemoryDb } from "../../support/memoryDb.ts";
import { removeDir } from "../../support/removeDir.ts";

const HTTP_SERVER = `const s = Bun.serve({port: 0, fetch: () => new Response("ok")}); console.log("\\u001B[32mLocal: http://localhost:" + s.port + "\\u001B[0m");`;

/** A command line that runs `script` in both sh and cmd.exe, which quote inline code differently. */
const runScript = (cwd: string, script: string) => {
  const path = join(cwd, `script-${Bun.hash(script)}.ts`);
  writeFileSync(path, script);
  return `bun "${path}"`;
};

const layerFor = (options: DevServerServiceOptions, { db } = makeMemoryDb()) =>
  Layer.provideMerge(
    devServerLayer({ stopGraceMs: 1_000, startWaitMs: 8_000, ...options }),
    Layer.merge(
      EventBus.layer,
      Layer.succeed(SqliteDatabase, SqliteDatabase.of({ db, ping: () => Effect.succeed(true) })),
    ),
  );

let cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.reverse()) await cleanup();
  cleanups = [];
});

const setup = async (options: DevServerServiceOptions = {}) => {
  const cwd = await mkdtemp(join(tmpdir(), "devserver-test-"));
  const runtime = ManagedRuntime.make(layerFor(options));
  const events: ServerPushEvent[] = [];
  const bus = await runtime.runPromise(EventBus.EventBus);
  bus.subscribe((event) => events.push(event));
  cleanups.push(async () => {
    await runtime.dispose();
    removeDir(cwd);
  });
  const run = <A, E>(f: (s: DevServerService["Service"]) => Effect.Effect<A, E>) =>
    runtime.runPromise(Effect.flatMap(DevServerService, f));

  return { cwd, run, events };
};

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const expectRunning = (server: DevServerSnapshot) => {
  if (server.status !== "running") throw new Error(`expected running, got ${server.status}`);
  return server;
};

describe("DevServerService", () => {
  it("detects the url from ANSI output, reports running, and serves requests", async () => {
    const { cwd, run, events } = await setup();
    const { server, reused } = await run((s) =>
      s.start({ command: runScript(cwd, HTTP_SERVER), cwd }),
    );
    const running = expectRunning(server);

    expect(reused).toBe(false);
    expect(running.origin).toBe("managed");
    expect(running.url).toBe(`http://127.0.0.1:${running.port}`);
    expect((await fetch(running.url)).status).toBe(200);
    expect(
      events.some((e) => e.kind === "devServer.updated" && e.server.status === "running"),
    ).toBe(true);
  });

  it("reuses a healthy server for the same command and spawns one process", async () => {
    const { cwd, run } = await setup();
    const command = runScript(cwd, HTTP_SERVER);
    const first = await run((s) => s.start({ command, cwd }));
    const second = await run((s) => s.start({ command: `  ${command}`, cwd }));
    const all = await run((s) => s.list());

    expect(second.reused).toBe(true);
    expect(second.server.id).toBe(first.server.id);
    expect(all).toHaveLength(1);
  });

  it("keeps at most 500 log lines and flags truncation", async () => {
    const { cwd, run } = await setup({ startWaitMs: 400 });
    const script = `for (let i = 0; i < 800; i++) console.log("row " + i); setInterval(() => {}, 1000);`;
    const { server } = await run((s) =>
      s.start({ command: runScript(cwd, script), cwd, name: "spam" }),
    );
    await Bun.sleep(500);
    const logs = await run((s) => s.logs(server.id));

    expect(logs.lines.length).toBeLessThanOrEqual(500);
    expect(logs.truncated).toBe(true);
    expect(logs.lines.at(-1)?.text).toBe("row 799");
  });

  it("stop kills the whole process group and frees the port", async () => {
    const { cwd, run } = await setup();
    const pidFile = join(cwd, "child.pid");
    const command = runScript(
      cwd,
      `const child = Bun.spawn([process.execPath, "-e", "setTimeout(() => {}, 300_000)"]);
      await Bun.write(${JSON.stringify(pidFile)}, String(child.pid));
      ${HTTP_SERVER}`,
    );
    const { server } = await run((s) => s.start({ command, cwd }));
    const running = expectRunning(server);
    const leader = running.pid ?? 0;
    const child = Number(readFileSync(pidFile, "utf8"));

    expect(isAlive(child)).toBe(true);
    const stopped = await run((s) => s.stop(running.id));
    expect(stopped.status).toBe("stopped");
    expect(isAlive(leader)).toBe(false);
    expect(isAlive(child)).toBe(false);
    expect(await probePort(running.port)).toBe(false);

    const again = await run((s) => s.stop(running.id));
    expect(again.status).toBe("stopped");
  });

  it("registers an externally listening port without spawning", async () => {
    const { cwd, run } = await setup();
    const external = Bun.serve({ port: 0, fetch: () => new Response("x") });
    const externalPort = Number(external.port);
    cleanups.push(async () => void external.stop(true));
    const { server, reused } = await run((s) =>
      s.start({ command: "bun run never-spawned", cwd, port: externalPort }),
    );

    expect(reused).toBe(true);
    expect(server.origin).toBe("external");
    expect(expectRunning(server).pid).toBeNull();
    const refused = await run((s) => Effect.flip(s.stop(server.id)));
    expect(refused.reason).toBe("invalid");

    await external.stop(true);
    const after = await run((s) => s.get(server.id));
    expect(after.status).toBe("stopped");
  });

  it("rejects a working directory that does not exist", async () => {
    const { cwd, run } = await setup();
    const error = await run((s) =>
      Effect.flip(s.start({ command: "true", cwd: join(cwd, "nope") })),
    );

    expect(error.reason).toBe("invalid");
    expect(error.message).toContain("does not exist");
  });

  it("marks a process that exits on its own as crashed with its exit code", async () => {
    const { cwd, run } = await setup();
    const { server } = await run((s) =>
      s.start({
        command: runScript(cwd, `console.error("boom"); process.exit(3);`),
        cwd,
        name: "bad",
      }),
    );

    expect(server.status).toBe("crashed");
    if (server.status !== "crashed") return;
    expect(server.exitCode).toBe(3);
    expect(server.error).toContain("Exited with code 3");
    expect(server.error).toContain("boom");
  });

  it("refuses to start past the server limit", async () => {
    const { cwd, run } = await setup({ maxServers: 1 });
    await run((s) => s.start({ command: runScript(cwd, HTTP_SERVER), cwd }));
    const error = await run((s) => Effect.flip(s.start({ command: "sleep 100", cwd, name: "b" })));

    expect(error.reason).toBe("limit");
  });

  it("restarts under the same id with a fresh process", async () => {
    const { cwd, run } = await setup();
    const { server } = await run((s) => s.start({ command: runScript(cwd, HTTP_SERVER), cwd }));
    const before = expectRunning(server);
    const after = expectRunning(await run((s) => s.restart(server.id)));

    expect(after.id).toBe(before.id);
    expect(after.pid).not.toBe(before.pid);
    expect((await fetch(after.url)).status).toBe(200);
  });

  it("stops every managed server when the layer shuts down", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "devserver-test-"));
    cleanups.push(async () => removeDir(cwd));
    const runtime = ManagedRuntime.make(layerFor({}));
    const { server } = await runtime.runPromise(
      Effect.flatMap(DevServerService, (s) =>
        s.start({ command: runScript(cwd, HTTP_SERVER), cwd }),
      ),
    );
    const running = expectRunning(server);

    await runtime.dispose();
    expect(await probePort(running.port)).toBe(false);
  });
});
