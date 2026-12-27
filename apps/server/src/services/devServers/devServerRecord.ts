import { realpath, stat } from "node:fs/promises";
import type { DevServerSnapshot } from "@scuttle/contracts";
import type { DevServerId, ProjectId, ThreadId } from "@scuttle/shared/ids";
import type { LogBuffer } from "./devServerOutput.ts";
import type { ExitInfo, ShellProcess } from "./devServerProcess.ts";

const CRASH_OUTPUT_LINES = 10;
const CRASH_OUTPUT_CHARS = 1_000;

export type DevServerFailureReason = "invalid" | "not-found" | "limit" | "spawn";

export class DevServerFailure extends Error {
  constructor(
    readonly reason: DevServerFailureReason,
    detail: string,
  ) {
    super(detail);
  }
}

export interface Run {
  readonly proc: ShellProcess;
  readonly settled: Promise<void>;
  stopRequested: boolean;
  stopping: Promise<void> | null;
  timer: ReturnType<typeof setInterval> | null;
}

export interface DevServerSpec {
  readonly projectId: ProjectId | null;
  readonly threadId: ThreadId | null;
  readonly name: string;
  readonly command: string;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly requestedPort: number | null;
}

/** Who needs a server, and since when. A null thread is the user, who keeps it until they stop it. */
export type DevServerOwners = Map<ThreadId | null, string>;

export interface ServerRecord extends DevServerSpec {
  readonly id: DevServerId;
  readonly origin: "managed" | "external";
  readonly seq: number;
  readonly owners: DevServerOwners;
  startedAt: string;
  status: DevServerSnapshot["status"];
  pid: number | null;
  port: number | null;
  url: string | null;
  exitCode: number | null;
  stoppedAt: string | null;
  error: string;
  notice: string | null;
  lastOutputAt: string | null;
  buffer: LogBuffer;
  run: Run | null;
  /** Changes on every relaunch and stop, so a launch that finishes late can tell it was overtaken. */
  attempt: number;
  /** The port it last answered on, or null if it never came up. */
  lastPort: number | null;
  readyAtMs: number | null;
  crashRestarts: number;
  restartTimer: ReturnType<typeof setTimeout> | null;
}

export const toSnapshot = (record: ServerRecord): DevServerSnapshot => {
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
    ...(record.notice === null ? {} : { notice: record.notice }),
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

export const describeCrash = (info: ExitInfo, buffer: LogBuffer): string => {
  const head =
    info.exitCode === null
      ? `Terminated by ${info.signal ?? "an unknown signal"}`
      : `Exited with code ${info.exitCode}`;
  const output = buffer.lines
    .slice(-CRASH_OUTPUT_LINES)
    .map((line) => line.text)
    .join("\n")
    .slice(-CRASH_OUTPUT_CHARS);

  return output.length === 0 ? head : `${head}. Last output:\n${output}`;
};

export const validateCwd = async (cwd: string): Promise<string> => {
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
