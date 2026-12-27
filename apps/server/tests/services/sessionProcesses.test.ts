import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { type ProcessIdentity, processStartTime } from "../../src/providers/providerTree.ts";
import { endLeftoverProcesses } from "../../src/services/sessionProcesses.ts";
import { isAlive } from "../support/providerProcessHost.ts";
import { waitUntil } from "../support/wait.ts";

const HOUR_MS = 3_600_000;
const IDLE = "setInterval(() => {}, 1000)";
const PROVIDER_WITH_TOOL = `
const tool = Bun.spawn([process.execPath, "-e", ${JSON.stringify(IDLE)}], { stdio: ["ignore", "ignore", "ignore"], windowsHide: true });
console.log(tool.pid);
${IDLE};`;

describe("endLeftoverProcesses", () => {
  let db: Database;
  let spawned: Bun.Subprocess[];
  beforeEach(() => {
    db = new Database(":memory:");
    applyScuttleMigrations(db);
    spawned = [];
  });
  afterEach(async () => {
    for (const proc of spawned) proc.kill("SIGKILL");
    await Promise.all(spawned.map((proc) => proc.exited));
    db.close();
  });

  const spawn = (script: string) => {
    const proc = Bun.spawn([process.execPath, "-e", script], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      detached: process.platform !== "win32",
      windowsHide: true,
    });
    spawned.push(proc);
    return proc;
  };
  const identify = async ({ pid }: Bun.Subprocess): Promise<ProcessIdentity> => {
    const startedAt = await processStartTime(pid);
    if (startedAt === null) throw new Error(`Process ${pid} already exited.`);
    return { pid, startedAt };
  };
  const exitedServer = async (): Promise<ProcessIdentity> => {
    const server = spawn(IDLE);
    const identity = await identify(server);
    server.kill("SIGKILL");
    await server.exited;
    return identity;
  };
  const record = (provider: ProcessIdentity, server: ProcessIdentity) =>
    db
      .query("INSERT INTO provider_processes VALUES (?, ?, 'thread', ?, ?)")
      .run(provider.pid, provider.startedAt, server.pid, server.startedAt);
  const recorded = () => db.query("SELECT pid FROM provider_processes").all().length;

  it("ends the whole tree a dead server left behind", async () => {
    const provider = spawn(PROVIDER_WITH_TOOL);
    const { value } = await provider.stdout.getReader().read();
    const toolPid = Number(new TextDecoder().decode(value));
    record(await identify(provider), await exitedServer());

    await endLeftoverProcesses(db);

    await waitUntil(() => !isAlive(provider.pid) && !isAlive(toolPid));
    expect(recorded()).toBe(0);
  });

  it("leaves a process alone when it reused the recorded pid", async () => {
    const stranger = spawn(IDLE);
    const { pid, startedAt } = await identify(stranger);
    record({ pid, startedAt: startedAt - HOUR_MS }, await exitedServer());

    await endLeftoverProcesses(db);

    expect(isAlive(pid)).toBe(true);
    expect(recorded()).toBe(0);
  });

  it("leaves a process alone while the server that started it runs", async () => {
    const provider = spawn(IDLE);
    record(await identify(provider), await identify(spawn(IDLE)));

    await endLeftoverProcesses(db);

    expect(isAlive(provider.pid)).toBe(true);
    expect(recorded()).toBe(1);
  });
});
