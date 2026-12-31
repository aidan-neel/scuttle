import type { ServerPushEvent, WorktreeSlot } from "@scuttle/contracts";
import { slotEnv } from "../worktree/slotStore.ts";
import { createLineSplitter, parseLocalUrl, pushLogLine } from "./devServerOutput.ts";
import {
  sleepMs,
  type ExitInfo,
  type ShellProcess,
  type spawnShell,
  terminateProcess,
} from "./devServerProcess.ts";
import {
  describeCrash,
  DevServerFailure,
  type Run,
  type ServerRecord,
  toSnapshot,
  validateCwd,
} from "./devServerRecord.ts";
import { isHealthy } from "./devServerRegistry.ts";
import { describeDrift, isOtherCheckout } from "./devServerSlot.ts";
import { planRestart, type RestartPolicy } from "./devServerRestart.ts";
import type { DevServerStore } from "./devServerStore.ts";
import type { LocalHost } from "./portProbe.ts";

export interface DevServerSupervisorOptions {
  readonly readyTimeoutMs: number;
  readonly stopGraceMs: number;
  readonly portWaitMs: number;
  readonly restartPolicy: RestartPolicy;
}

export interface DevServerSupervisorInput {
  readonly options: DevServerSupervisorOptions;
  readonly baseEnv: Record<string, string | undefined>;
  readonly publish: (event: ServerPushEvent) => void;
  readonly store: DevServerStore;
  readonly spawn: typeof spawnShell;
  readonly findHost: (port: number) => Promise<LocalHost | null>;
  readonly now: () => number;
  /** The slot of the worktree that holds a folder. Left out, no folder has one. */
  readonly findSlot?: (cwd: string) => WorktreeSlot | null;
}

const POLL_MS = 250;
const LAST_OUTPUT_WAIT_MS = 500;

/** Runs the process behind each record: launch, readiness, crash restarts, and stop. */
export const createDevServerSupervisor = (
  input: DevServerSupervisorInput & {
    readonly onFinished: () => void;
    readonly healthyRecords: () => ReadonlyArray<ServerRecord>;
  },
) => {
  const { options, baseEnv, publish, store, findHost, now, onFinished } = input;
  let closing = false;

  const announce = (record: ServerRecord) => {
    publish({ kind: "devServer.updated", server: toSnapshot(record) });
  };

  const finish = (record: ServerRecord, status: "stopped" | "crashed", error: string) => {
    if (!isHealthy(toSnapshot(record))) return;
    record.status = status;
    record.error = error;
    record.stoppedAt = new Date().toISOString();
    // Shutdown stops servers too, but those must come back on the next start.
    if (!closing) store.remove(record.id);
    announce(record);
    onFinished();
  };

  const markRunning = (record: ServerRecord, port: number, host: LocalHost) => {
    if (record.lastPort !== null && record.lastPort !== port) {
      record.notice = `Came back on port ${port}. It was on port ${record.lastPort} before.`;
    }
    const drift = describeDrift(record.requestedPort, port);
    if (drift !== null) {
      const crash = record.crashRestarts > 0 ? record.notice : null;
      record.notice = crash === null ? drift : `${drift} ${crash}`;
    }
    record.status = "running";
    record.port = port;
    record.url = (record.url ?? `http://127.0.0.1:${port}`).replace("127.0.0.1", host);
    record.lastPort = port;
    record.readyAtMs = now();
    store.save(record);
    announce(record);
  };

  const checkReady = async (record: ServerRecord, run: Run) => {
    const port = record.port;
    if (record.run !== run || record.status !== "starting" || port === null) return;
    const host = await findHost(port);
    if (host === null) return;
    if (record.run !== run || record.status !== "starting" || record.port !== port) return;
    const holder = input
      .healthyRecords()
      .find(
        (other) =>
          other !== record &&
          other.status === "running" &&
          other.port === port &&
          isOtherCheckout(other.cwd, record.cwd),
      );
    if (holder !== undefined) {
      const notice = `Port ${port} answers, but that is dev server "${holder.name}" in another checkout, ${holder.cwd}.`;
      if (record.notice !== notice) {
        record.notice = notice;
        announce(record);
      }
      return;
    }
    markRunning(record, port, host);
  };

  const onLine = (record: ServerRecord, run: Run, stream: "stdout" | "stderr", text: string) => {
    const at = new Date().toISOString();
    pushLogLine(record.buffer, { stream, text, at });
    record.lastOutputAt = at;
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

  const settleCrash = (record: ServerRecord, info: ExitInfo) => {
    const detail = describeCrash(info, record.buffer);
    const policy = options.restartPolicy;
    const plan = planRestart(policy, {
      provedWorking: record.lastPort !== null,
      restartsUsed: record.crashRestarts,
      uptimeMs: record.readyAtMs === null ? 0 : now() - record.readyAtMs,
    });
    record.readyAtMs = null;

    if (plan.kind === "give-up") {
      const summary =
        plan.restartsUsed === 0 ? "" : `Still crashing after ${plan.restartsUsed} restarts. `;
      finish(record, "crashed", `${summary}${detail}`);
      return;
    }

    record.crashRestarts = plan.attempt;
    record.status = "starting";
    record.notice = `Crashed; restart ${plan.attempt} of ${policy.delaysMs.length}. ${detail}`;
    announce(record);
    record.restartTimer = setTimeout(() => void relaunch(record), plan.delayMs);
    record.restartTimer.unref?.();
  };

  const settleExit = async (record: ServerRecord, run: Run, info: ExitInfo) => {
    if (run.timer !== null) clearInterval(run.timer);
    run.timer = null;
    if (record.run !== run) return;

    if (!run.stopRequested) {
      run.proc.signalGroup("SIGKILL");
      await Promise.race([run.proc.outputClosed, sleepMs(LAST_OUTPUT_WAIT_MS)]);
    }
    record.run = null;
    record.pid = null;
    record.exitCode = info.exitCode;
    if (run.stopRequested || closing) finish(record, "stopped", "");
    else settleCrash(record, info);
  };

  const launch = async (record: ServerRecord) => {
    const { attempt } = record;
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
    const slot = input.findSlot?.(record.cwd) ?? null;
    const env: Record<string, string | undefined> = {
      ...baseEnv,
      ...(slot === null ? {} : slotEnv(slot)),
      ...record.env,
    };
    if (record.requestedPort !== null) env.PORT = String(record.requestedPort);

    let proc: ShellProcess;
    try {
      proc = await input.spawn({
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

    if (record.attempt !== attempt) {
      await terminateProcess(proc, options.stopGraceMs);
      return;
    }

    const run: Run = {
      proc,
      stopRequested: false,
      stopping: null,
      timer: null,
      settled: proc.exited.then((info) => settleExit(record, run, info)),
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
    record.lastOutputAt = null;
    store.save(record);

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

  const portIsFree = async (port: number, stillWanted: () => boolean) => {
    const deadline = Date.now() + options.portWaitMs;
    while ((await findHost(port)) !== null) {
      if (Date.now() >= deadline || !stillWanted()) return false;
      await sleepMs(POLL_MS);
    }

    return true;
  };

  /** Starts a known server again on its port. A port someone else holds is reported, never freed. */
  const relaunch = async (record: ServerRecord) => {
    record.attempt += 1;
    record.restartTimer = null;
    record.status = "starting";
    const { attempt } = record;
    const stillWanted = () => record.attempt === attempt;
    const port = record.requestedPort ?? record.lastPort;

    try {
      await validateCwd(record.cwd);
      if (port !== null && !(await portIsFree(port, stillWanted))) {
        throw new DevServerFailure(
          "spawn",
          `Port ${port} is in use by a program Scuttle did not start, so this server was not started again. Free the port, then restart the server.`,
        );
      }
      if (stillWanted()) await launch(record);
    } catch (error) {
      if (!stillWanted()) return;
      finish(record, "crashed", error instanceof Error ? error.message : String(error));
    }
  };

  const stopRecord = async (record: ServerRecord) => {
    if (!isHealthy(toSnapshot(record))) return;

    record.attempt += 1;
    if (record.restartTimer !== null) clearTimeout(record.restartTimer);
    record.restartTimer = null;
    const { run } = record;
    if (run === null) {
      finish(record, "stopped", "");
      return;
    }

    run.stopRequested = true;
    run.stopping ??= terminateProcess(run.proc, options.stopGraceMs);
    await run.stopping;
    await run.settled;
  };

  const beginShutdown = () => {
    closing = true;
  };

  return { announce, finish, launch, relaunch, stopRecord, beginShutdown };
};
