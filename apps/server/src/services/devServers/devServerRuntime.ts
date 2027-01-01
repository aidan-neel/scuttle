import type {
  DevServerLogs,
  StartDevServerRequest,
  StartDevServerResult,
} from "@scuttle/contracts";
import { DevServerId, type ProjectId } from "@scuttle/shared/ids";
import { isSlotPort } from "../worktree/slotStore.ts";
import { type FinishedThread, releaseOwner } from "./devServerLifetime.ts";
import { createLogBuffer, tailLogLines } from "./devServerOutput.ts";
import { sleepMs } from "./devServerProcess.ts";
import {
  DevServerFailure,
  type DevServerOwners,
  type DevServerSpec,
  type ServerRecord,
  toSnapshot,
  validateCwd,
} from "./devServerRecord.ts";
import {
  deriveName,
  findPortOwner,
  findReusable,
  isHealthy,
  normalizeCommand,
} from "./devServerRegistry.ts";
import {
  isOtherCheckout,
  pickSlotPort,
  refuseForeignPort,
  refuseOtherCheckout,
} from "./devServerSlot.ts";
import { createDevServerSupervisor, type DevServerSupervisorInput } from "./devServerSupervisor.ts";

export interface DevServerRuntimeInput extends DevServerSupervisorInput {
  readonly options: DevServerSupervisorInput["options"] & {
    readonly maxServers: number;
    readonly startWaitMs: number;
  };
}

const MAX_FINISHED = 20;

export const createDevServerRuntime = (input: DevServerRuntimeInput) => {
  const { options, publish, store, findHost, now } = input;
  const records = new Map<DevServerId, ServerRecord>();
  let seq = 0;

  const healthyRecords = () => [...records.values()].filter((r) => isHealthy(toSnapshot(r)));

  const pruneFinished = () => {
    const finished = [...records.values()]
      .filter((r) => !isHealthy(toSnapshot(r)))
      .sort((a, b) => (a.stoppedAt ?? "").localeCompare(b.stoppedAt ?? "") || a.seq - b.seq);

    for (const record of finished.slice(0, Math.max(0, finished.length - MAX_FINISHED))) {
      records.delete(record.id);
      publish({ kind: "devServer.removed", serverId: record.id });
    }
  };

  const { announce, finish, launch, relaunch, stopRecord, beginShutdown } =
    createDevServerSupervisor({ ...input, onFinished: pruneFinished, healthyRecords });

  const settleStart = async (record: ServerRecord) => {
    const deadline = Date.now() + options.startWaitMs;
    while (record.status === "starting" && Date.now() < deadline) {
      await sleepMs(25);
    }
  };

  const addRecord = (
    spec: DevServerSpec,
    initial: Pick<ServerRecord, "id" | "origin" | "owners" | "lastPort">,
  ): ServerRecord => {
    seq += 1;
    const record: ServerRecord = {
      ...spec,
      ...initial,
      seq,
      startedAt: new Date().toISOString(),
      status: "starting",
      pid: null,
      port: spec.requestedPort,
      url: null,
      exitCode: null,
      stoppedAt: null,
      error: "",
      notice: null,
      lastOutputAt: null,
      buffer: createLogBuffer(),
      run: null,
      attempt: 0,
      readyAtMs: null,
      crashRestarts: 0,
      restartTimer: null,
    };
    records.set(record.id, record);

    return record;
  };

  const candidates = () =>
    healthyRecords().map((r) => ({
      id: r.id,
      cwd: r.cwd,
      port: r.requestedPort,
      name: r.name,
      command: r.command,
    }));

  const reuseFor = (
    cwd: string,
    spec: { port: number | null; name: string; command: string },
  ): ServerRecord | null => {
    const hit = findReusable(candidates(), { cwd, ...spec });
    if (hit !== null) return records.get(DevServerId.make(hit.id)) ?? null;
    if (spec.port === null) return null;

    const owner = findPortOwner(healthyRecords(), spec.port);
    if (owner !== null && isOtherCheckout(owner.cwd, cwd)) {
      throw refuseOtherCheckout(owner, spec.port, input.findSlot?.(cwd) ?? null);
    }
    return owner;
  };

  const isUnclaimed = async (port: number) =>
    !healthyRecords().some((r) => r.port === port || r.requestedPort === port) &&
    (await findHost(port)) === null;

  const refreshExternal = async (record: ServerRecord) => {
    if (record.origin !== "external" || record.status !== "running" || record.port === null) return;
    if ((await findHost(record.port)) !== null) return;
    finish(record, "stopped", "");
  };

  const getRecord = (id: DevServerId): ServerRecord => {
    const record = records.get(id);
    if (record === undefined) {
      throw new DevServerFailure(
        "not-found",
        `No dev server with id ${id}. List servers to see current ids.`,
      );
    }

    return record;
  };

  const requireManaged = (record: ServerRecord) => {
    if (record.origin === "external") {
      throw new DevServerFailure(
        "invalid",
        "Scuttle did not start this server; stop it where it was started.",
      );
    }
  };

  const assertCapacity = (excluding?: ServerRecord) => {
    const count = healthyRecords().filter((r) => r !== excluding).length;
    if (count < options.maxServers) return;
    throw new DevServerFailure(
      "limit",
      `${options.maxServers} dev servers are already running. Stop one (or reuse it) before starting another.`,
    );
  };

  const start = async (request: StartDevServerRequest): Promise<StartDevServerResult> => {
    const cwd = await validateCwd(request.cwd);
    const command = normalizeCommand(request.command);
    const port = request.port ?? null;
    const spec = { port, name: request.name ?? deriveName(command), command };
    const reuse = request.reuseExisting !== false;

    const share = (record: ServerRecord): StartDevServerResult => {
      record.owners.set(request.threadId ?? null, new Date(now()).toISOString());
      if (record.origin === "managed") store.save(record);
      return { server: toSnapshot(record), reused: true };
    };

    const existing = reuse ? reuseFor(cwd, spec) : null;
    if (existing !== null) return share(existing);

    const externalHost = reuse && port !== null ? await findHost(port) : null;
    const slot = input.findSlot?.(cwd) ?? null;
    if (externalHost !== null && port !== null && slot !== null && !isSlotPort(slot, port)) {
      throw refuseForeignPort(port, slot);
    }
    const requestedPort =
      port ?? (slot === null ? null : await pickSlotPort(cwd, slot, isUnclaimed));
    const raced = reuse ? reuseFor(cwd, spec) : null;
    if (raced !== null) return share(raced);

    const owners: DevServerOwners = new Map([
      [request.threadId ?? null, new Date(now()).toISOString()],
    ]);
    const details: DevServerSpec = {
      projectId: request.projectId ?? null,
      threadId: request.threadId ?? null,
      name: spec.name,
      command,
      cwd,
      env: request.env ?? {},
      requestedPort,
    };
    const id = DevServerId.make(`dev-${crypto.randomUUID()}`);

    if (externalHost !== null && port !== null) {
      const record = addRecord(details, { id, origin: "external", owners, lastPort: port });
      record.status = "running";
      record.url = `http://${externalHost}:${port}`;
      record.notice = `Something Scuttle did not start already listens on port ${port}. Scuttle can't stop it or keep it running.`;
      announce(record);
      return { server: toSnapshot(record), reused: true };
    }

    assertCapacity();
    const record = addRecord(details, { id, origin: "managed", owners, lastPort: null });
    try {
      await launch(record);
    } catch (error) {
      records.delete(record.id);
      throw error;
    }
    await settleStart(record);

    return { server: toSnapshot(record), reused: false };
  };

  const list = async (filter?: { projectId?: ProjectId }) => {
    await Promise.all([...records.values()].map(refreshExternal));

    return [...records.values()]
      .filter((r) => filter?.projectId === undefined || r.projectId === filter.projectId)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.seq - a.seq)
      .map(toSnapshot);
  };

  const get = async (id: DevServerId) => {
    const record = getRecord(id);
    await refreshExternal(record);

    return toSnapshot(record);
  };

  const stop = async (id: DevServerId) => {
    const record = getRecord(id);
    requireManaged(record);
    await stopRecord(record);

    return toSnapshot(record);
  };

  const restart = async (id: DevServerId) => {
    const record = getRecord(id);
    requireManaged(record);
    await stopRecord(record);
    assertCapacity(record);
    if (record.owners.size === 0) record.owners.set(null, new Date(now()).toISOString());
    record.crashRestarts = 0;
    record.lastPort = null;
    record.notice = null;
    record.buffer = createLogBuffer();
    await relaunch(record);
    await settleStart(record);

    return toSnapshot(record);
  };

  const logs = async (id: DevServerId, tail?: number): Promise<DevServerLogs> => {
    const record = getRecord(id);
    const { lines, truncated } = tailLogLines(record.buffer, tail);

    return { id, lines, truncated };
  };

  const release = async (finished: FinishedThread) => {
    const released = healthyRecords().filter(
      (record) => record.origin === "managed" && releaseOwner(record.owners, finished),
    );
    await Promise.all(
      released.map((record) =>
        record.owners.size === 0 ? stopRecord(record) : store.save(record),
      ),
    );
  };

  /** Starts the servers an earlier Scuttle left running, without waiting for them to be ready. */
  const restore = (finishedOwners: (owners: DevServerOwners) => ReadonlyArray<FinishedThread>) => {
    for (const { id, spec, owners, lastPort } of store.list()) {
      for (const finished of finishedOwners(owners)) releaseOwner(owners, finished);
      if (owners.size === 0) {
        store.remove(id);
        continue;
      }
      const record = addRecord(spec, { id, origin: "managed", owners, lastPort });
      announce(record);
      void relaunch(record);
    }
  };

  const stopAll = async () => {
    beginShutdown();
    await Promise.all(healthyRecords().map((r) => (r.origin === "managed" ? stopRecord(r) : null)));
  };

  return { start, list, get, stop, restart, logs, release, restore, stopAll };
};
