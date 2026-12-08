import { realpath, stat } from "node:fs/promises";
import type {
  DevServerLogs,
  DevServerSnapshot,
  ServerPushEvent,
  StartDevServerRequest,
  StartDevServerResult,
} from "@scuttle/contracts";
import { DevServerId, type ProjectId, type ThreadId } from "@scuttle/shared/ids";
import {
  createLineSplitter,
  createLogBuffer,
  parseLocalUrl,
  pushLogLine,
  tailLogLines,
  type LogBuffer,
} from "./devServerOutput.ts";
import {
  sleepMs,
  spawnShell,
  terminateProcess,
  type ExitInfo,
  type ShellProcess,
} from "./devServerProcess.ts";
import {
  deriveName,
  findPortOwner,
  findReusable,
  isHealthy,
  normalizeCommand,
} from "./devServerRegistry.ts";
import { probePort } from "./portProbe.ts";

export type DevServerFailureReason = "invalid" | "not-found" | "limit" | "spawn";

export class DevServerFailure extends Error {
  constructor(
    readonly reason: DevServerFailureReason,
    detail: string,
  ) {
    super(detail);
  }
}

export interface DevServerRuntimeOptions {
  readonly maxServers: number;
  readonly readyTimeoutMs: number;
  readonly stopGraceMs: number;
  readonly startWaitMs: number;
}

export interface DevServerRuntimeInput {
  readonly options: DevServerRuntimeOptions;
  readonly baseEnv: Record<string, string | undefined>;
  readonly publish: (event: ServerPushEvent) => void;
}

const MAX_FINISHED = 20;
const POLL_MS = 250;

interface Run {
  readonly proc: ShellProcess;
  readonly settled: Promise<void>;
  stopRequested: boolean;
  stopping: Promise<void> | null;
  timer: ReturnType<typeof setInterval> | null;
}

interface ServerRecord {
  readonly id: DevServerId;
  readonly origin: "managed" | "external";
  readonly projectId: ProjectId | null;
  readonly threadId: ThreadId | null;
  readonly name: string;
  readonly command: string;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly requestedPort: number | null;
  readonly seq: number;
  startedAt: string;
  status: DevServerSnapshot["status"];
  pid: number | null;
  port: number | null;
  url: string | null;
  exitCode: number | null;
  stoppedAt: string | null;
  error: string;
  lastOutputAt: string | null;
  lastStderr: string | null;
  buffer: LogBuffer;
  run: Run | null;
}

const toSnapshot = (record: ServerRecord): DevServerSnapshot => {
  const base = {
    id: record.id,
    origin: record.origin,
    projectId: record.projectId,
    threadId: record.threadId,
    name: record.name,
    command: record.command,
    cwd: record.cwd,
    startedAt: record.startedAt,
    lastOutputAt: record.lastOutputAt,
  };
  const stoppedAt = record.stoppedAt ?? record.startedAt;

  if (record.status === "stopped") {
    return { ...base, status: "stopped", exitCode: record.exitCode, stoppedAt };
  }
  if (record.status === "crashed") {
    return {
      ...base,
      status: "crashed",
      exitCode: record.exitCode,
      stoppedAt,
      error: record.error,
    };
  }
  if (record.status === "running" && record.port !== null) {
    return {
      ...base,
      status: "running",
      pid: record.pid,
      port: record.port,
      url: record.url ?? `http://127.0.0.1:${record.port}`,
    };
  }

  return { ...base, status: "starting", pid: record.pid ?? 0, port: record.port };
};

const describeExit = (info: ExitInfo, lastStderr: string | null): string => {
  const head =
    info.exitCode === null
      ? `Terminated by ${info.signal ?? "an unknown signal"}`
      : `Exited with code ${info.exitCode}`;

  return lastStderr === null ? head : `${head}: ${lastStderr}`;
};

const validateCwd = async (cwd: string): Promise<string> => {
  const fix = "Pass the absolute path of an existing project directory.";
  try {
    const canonical = await realpath(cwd);
    const info = await stat(canonical);
    if (info.isDirectory()) return canonical;
  } catch {
    throw new DevServerFailure("invalid", `The working directory "${cwd}" does not exist. ${fix}`);
  }

  throw new DevServerFailure(
    "invalid",
    `The working directory "${cwd}" is not a directory. ${fix}`,
  );
};

export const createDevServerRuntime = (input: DevServerRuntimeInput) => {
  const { options, baseEnv, publish } = input;
  const records = new Map<DevServerId, ServerRecord>();
  let seq = 0;

  const announce = (record: ServerRecord) => {
    publish({ kind: "devServer.updated", server: toSnapshot(record) });
  };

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

  const finish = (record: ServerRecord, status: "stopped" | "crashed", error: string) => {
    if (!isHealthy(toSnapshot(record))) return;
    record.status = status;
    record.error = error;
    record.stoppedAt = new Date().toISOString();
    announce(record);
    pruneFinished();
  };

  const markRunning = (record: ServerRecord, port: number) => {
    record.status = "running";
    record.port = port;
    record.url ??= `http://127.0.0.1:${port}`;
    announce(record);
  };

  const checkReady = async (record: ServerRecord, run: Run) => {
    const port = record.port;
    if (record.run !== run || record.status !== "starting" || port === null) return;
    if (!(await probePort(port))) return;
    if (record.run !== run || record.status !== "starting" || record.port !== port) return;
    markRunning(record, port);
  };

  const onLine = (record: ServerRecord, run: Run, stream: "stdout" | "stderr", text: string) => {
    const at = new Date().toISOString();
    pushLogLine(record.buffer, { stream, text, at });
    record.lastOutputAt = at;
    if (stream === "stderr") record.lastStderr = text.slice(0, 300);
    if (record.status !== "starting") return;

    const detected = parseLocalUrl(text);
    if (detected === null) return;
    if (detected.port !== record.port) {
      record.port = detected.port;
      record.url = detected.url;
      announce(record);
    }
    void checkReady(record, run);
  };

  const launch = async (record: ServerRecord) => {
    let current: Run | null = null;
    const early: Array<readonly ["stdout" | "stderr", string]> = [];
    const route = (stream: "stdout" | "stderr", line: string) => {
      if (current === null) early.push([stream, line]);
      else onLine(record, current, stream, line);
    };
    const splitters = {
      stdout: createLineSplitter((line) => route("stdout", line)),
      stderr: createLineSplitter((line) => route("stderr", line)),
    };
    const env: Record<string, string | undefined> = { ...baseEnv, ...record.env };
    if (record.requestedPort !== null) env.PORT = String(record.requestedPort);

    let proc: ShellProcess;
    try {
      proc = await spawnShell({
        command: record.command,
        cwd: record.cwd,
        env,
        onData: (stream, text) => splitters[stream].push(text),
        onClosed: () => {
          splitters.stdout.flush();
          splitters.stderr.flush();
        },
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new DevServerFailure(
        "spawn",
        `Could not start "${record.command}" in ${record.cwd}: ${reason}. Check the command and that its program is installed.`,
      );
    }

    const run: Run = {
      proc,
      stopRequested: false,
      stopping: null,
      timer: null,
      settled: proc.exited.then((info) => {
        if (run.timer !== null) clearInterval(run.timer);
        run.timer = null;
        if (record.run !== run) return;
        if (!run.stopRequested) proc.signalGroup("SIGKILL");
        record.pid = null;
        record.exitCode = info.exitCode;
        if (run.stopRequested) finish(record, "stopped", "");
        else finish(record, "crashed", describeExit(info, record.lastStderr));
      }),
    };
    current = run;
    record.run = run;
    record.pid = proc.pid;
    record.startedAt = new Date().toISOString();
    record.status = "starting";
    record.port = record.requestedPort;
    record.url = null;
    record.exitCode = null;
    record.stoppedAt = null;
    record.error = "";
    record.lastStderr = null;
    record.buffer = createLogBuffer();
    record.lastOutputAt = null;

    const deadline = Date.now() + options.readyTimeoutMs;
    run.timer = setInterval(() => {
      if (Date.now() >= deadline && run.timer !== null) {
        clearInterval(run.timer);
        run.timer = null;
        return;
      }
      void checkReady(record, run);
    }, POLL_MS);
    run.timer.unref?.();
    announce(record);
    for (const [stream, line] of early.splice(0)) onLine(record, run, stream, line);
  };

  const settleStart = async (record: ServerRecord) => {
    const deadline = Date.now() + options.startWaitMs;
    while (record.status === "starting" && Date.now() < deadline) {
      await sleepMs(25);
    }
  };

  const newRecord = (fields: Omit<ServerRecord, "seq" | "id" | "buffer" | "run">): ServerRecord => {
    seq += 1;
    return {
      ...fields,
      id: DevServerId.make(`dev-${crypto.randomUUID()}`),
      seq,
      buffer: createLogBuffer(),
      run: null,
    };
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

    return findPortOwner(healthyRecords(), spec.port);
  };

  const refreshExternal = async (record: ServerRecord) => {
    if (record.origin !== "external" || record.status !== "running" || record.port === null) return;
    if (await probePort(record.port)) return;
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

    const existing = reuse ? reuseFor(cwd, spec) : null;
    if (existing !== null) return { server: toSnapshot(existing), reused: true };

    const externallyListening = reuse && port !== null && (await probePort(port));
    const raced = reuse ? reuseFor(cwd, spec) : null;
    if (raced !== null) return { server: toSnapshot(raced), reused: true };

    const common = {
      projectId: request.projectId ?? null,
      threadId: request.threadId ?? null,
      name: spec.name,
      command,
      cwd,
      env: request.env ?? {},
      requestedPort: port,
      startedAt: new Date().toISOString(),
      exitCode: null,
      stoppedAt: null,
      error: "",
      lastOutputAt: null,
      lastStderr: null,
    };

    if (externallyListening && port !== null) {
      const record = newRecord({
        ...common,
        origin: "external",
        status: "running",
        pid: null,
        port,
        url: `http://127.0.0.1:${port}`,
      });
      records.set(record.id, record);
      announce(record);
      return { server: toSnapshot(record), reused: true };
    }

    assertCapacity();
    const record = newRecord({
      ...common,
      origin: "managed",
      status: "starting",
      pid: null,
      port,
      url: null,
    });
    records.set(record.id, record);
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

  const stopRecord = async (record: ServerRecord) => {
    const run = record.run;
    if (run === null || !isHealthy(toSnapshot(record))) return;

    run.stopRequested = true;
    run.stopping ??= terminateProcess(run.proc, options.stopGraceMs);
    await run.stopping;
    await run.settled;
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
    await launch(record);
    await settleStart(record);

    return toSnapshot(record);
  };

  const logs = async (id: DevServerId, tail?: number): Promise<DevServerLogs> => {
    const record = getRecord(id);
    const { lines, truncated } = tailLogLines(record.buffer, tail);

    return { id, lines, truncated };
  };

  const stopAll = async () => {
    await Promise.all(healthyRecords().map((r) => (r.origin === "managed" ? stopRecord(r) : null)));
  };

  return { start, list, get, stop, restart, logs, stopAll };
};
