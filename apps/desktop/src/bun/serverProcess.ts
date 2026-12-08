import { withToolPath } from "@scuttle/server/shellPath";
import { omitUndefined } from "@scuttle/shared/object";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { createServerLogWriter } from "./serverLog.ts";

export const SERVER_READY_PREFIX = "SCUTTLE_SERVER_READY ";
const SERVER_PID_RE = /^SCUTTLE_SERVER_PID (\d+)$/;
const DEFAULT_START_TIMEOUT_MS = 20_000;
const DEFAULT_STOP_TIMEOUT_MS = 5_000;
const STOP_SIGNAL_GRACE_MS = 2_000;
const MAX_STDERR_BYTES = 8_192;
const MAX_STDOUT_LINE_BYTES = 16_384;

export type StopSignal = "SIGTERM" | "SIGKILL";

export interface RunningDesktopServer {
  readonly url: string;
  readonly host: string;
  readonly port: number;
  readonly stop: (options?: { readonly hung?: boolean }) => Promise<void>;
  readonly onUnexpectedExit?: (listener: (detail: string) => void) => () => void;
}

export const parseServerReadyLine = (
  line: string,
): { readonly host: string; readonly port: number; readonly url: string } | null => {
  if (!line.startsWith(SERVER_READY_PREFIX)) return null;
  try {
    const parsed: unknown = JSON.parse(line.slice(SERVER_READY_PREFIX.length));
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "host" in parsed &&
      "port" in parsed &&
      "url" in parsed &&
      typeof parsed.host === "string" &&
      typeof parsed.port === "number" &&
      Number.isFinite(parsed.port) &&
      parsed.port > 0 &&
      typeof parsed.url === "string" &&
      parsed.url.length > 0
    ) {
      return { host: parsed.host, port: parsed.port, url: parsed.url };
    }
    return null;
  } catch {
    return null;
  }
};

export const resolveBundledBunExecutable = (
  execPath: string = process.execPath,
  platform: NodeJS.Platform = process.platform,
  existsSync: (targetPath: string) => boolean = NodeFS.existsSync,
): string | null => {
  const pathLib = platform === "win32" ? NodePath.win32 : NodePath;
  const bunName = platform === "win32" ? "bun.exe" : "bun";
  const baseName = pathLib.basename(execPath).toLowerCase();
  if (baseName === bunName) {
    return execPath;
  }
  const sibling = pathLib.join(pathLib.dirname(execPath), bunName);
  return existsSync(sibling) ? sibling : null;
};

const drainBoundedTail = (
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  onUpdate: (tail: string) => void,
  writeLog?: (chunk: Uint8Array) => void,
): Promise<string> =>
  (async () => {
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let tail = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        writeLog?.(value);
        tail += decoder.decode(value, { stream: true });
        if (tail.length > maxBytes) {
          tail = tail.slice(tail.length - maxBytes);
        }
        onUpdate(tail);
      }
      tail += decoder.decode();
      if (tail.length > maxBytes) {
        tail = tail.slice(tail.length - maxBytes);
      }
      onUpdate(tail);
      return tail;
    } catch {
      return tail;
    }
  })();

const waitForHttpReady = async (
  url: string,
  deadlineMs: number,
  isAborted: () => boolean,
): Promise<boolean> => {
  const healthUrl = `${url.replace(/\/+$/, "")}/api/health`;
  while (!isAborted() && Date.now() < deadlineMs) {
    try {
      const res = await fetch(healthUrl, { signal: AbortSignal.timeout(1_500) });
      if (res.ok) return true;
    } catch {
      // Wait for WSL2 localhost forwarding or loopback bind to become reachable.
    }
    if (isAborted()) return false;
    await Bun.sleep(100);
  }
  return false;
};

export const spawnManagedScuttleServer = async (options: {
  readonly cmd: ReadonlyArray<string>;
  readonly label: string;
  readonly env?: Record<string, string | undefined>;
  readonly cwd?: string;
  readonly startupTimeoutMs?: number;
  readonly stopTimeoutMs?: number;
  readonly stopSignalGraceMs?: number;
  readonly verifyHttpReady?: boolean;
  readonly logDir?: string;
  readonly signalServerPid?: (pid: number, signal: StopSignal) => Promise<void>;
}): Promise<RunningDesktopServer> => {
  const proc = Bun.spawn([...options.cmd], {
    ...omitUndefined({ cwd: options.cwd, env: options.env }),
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    windowsHide: true,
  });

  const writeLog = options.logDir === undefined ? undefined : createServerLogWriter(options.logDir);
  let latestStderr = "";
  const stderrDone = drainBoundedTail(
    proc.stderr,
    MAX_STDERR_BYTES,
    (tail) => {
      latestStderr = tail;
    },
    writeLog,
  );

  let stopped = false;
  let settled = false;
  const exitListeners = new Set<(detail: string) => void>();

  let stopping: Promise<void> | null = null;
  let serverPid: number | null = null;
  const exitedWithin = (ms: number): Promise<boolean> =>
    Promise.race([proc.exited.then(() => true), Bun.sleep(ms).then(() => false)]);
  const signal = (name: StopSignal) => {
    try {
      proc.kill(name);
    } catch {}
  };

  // When a launcher such as wsl.exe sits between us and the server, killing the launcher can
  // leave the server running, so the server's own pid is signalled first when it is known.
  const terminate = async (name: StopSignal) => {
    if (serverPid === null || options.signalServerPid === undefined) return signal(name);

    await options.signalServerPid(serverPid, name).catch(() => {});
  };

  const stop = (stopOptions?: { readonly hung?: boolean }): Promise<void> => {
    stopped = true;
    exitListeners.clear();
    stopping ??= (async () => {
      try {
        void proc.stdin.end();
      } catch {}
      const gracefulMs =
        stopOptions?.hung === true ? 0 : (options.stopTimeoutMs ?? DEFAULT_STOP_TIMEOUT_MS);
      if (await exitedWithin(gracefulMs)) return;
      const graceMs = options.stopSignalGraceMs ?? STOP_SIGNAL_GRACE_MS;
      await terminate("SIGTERM");
      if (await exitedWithin(graceMs)) return;
      await terminate("SIGKILL");
      if (await exitedWithin(graceMs)) return;
      signal("SIGKILL");
      await exitedWithin(graceMs);
    })();

    return stopping;
  };

  void proc.exited.then(async (code) => {
    if (stopped || !settled) return;
    const stderrText = (
      await Promise.race([stderrDone, Bun.sleep(250).then(() => latestStderr)])
    ).trim();
    const detail = stderrText
      ? `${options.label} exited unexpectedly (${code}): ${stderrText}`
      : `${options.label} exited unexpectedly with status ${code}.`;
    for (const listener of exitListeners) {
      try {
        listener(detail);
      } catch {}
    }
  });

  const startupTimeoutMs = options.startupTimeoutMs ?? DEFAULT_START_TIMEOUT_MS;
  const deadlineMs = Date.now() + startupTimeoutMs;

  return new Promise<RunningDesktopServer>((resolve, reject) => {
    const failStartup = (message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void stop();
      reject(new Error(message));
    };

    const timer = setTimeout(() => {
      const detail = latestStderr.trim();
      failStartup(
        detail
          ? `Timed out starting ${options.label}: ${detail}`
          : `Timed out starting ${options.label}.`,
      );
    }, startupTimeoutMs);

    void (async () => {
      let readyAnnounced = false;
      try {
        const reader = proc.stdout.getReader();
        const decoder = new TextDecoder();
        let lineBuf = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          writeLog?.(value);
          if (readyAnnounced) {
            continue;
          }
          lineBuf += decoder.decode(value, { stream: true });
          for (let idx = lineBuf.indexOf("\n"); idx !== -1; idx = lineBuf.indexOf("\n")) {
            const line = lineBuf.slice(0, idx).replace(/\r$/, "").trim();
            lineBuf = lineBuf.slice(idx + 1);
            const pidLine = SERVER_PID_RE.exec(line);
            if (pidLine?.[1] !== undefined) serverPid = Number.parseInt(pidLine[1], 10);
            const ready = parseServerReadyLine(line);
            if (ready !== null) {
              readyAnnounced = true;
              lineBuf = "";
              const finalizeReady = () => {
                if (settled || stopped) return;
                settled = true;
                clearTimeout(timer);
                resolve({
                  ...ready,
                  stop,
                  onUnexpectedExit: (listener) => {
                    exitListeners.add(listener);
                    return () => {
                      exitListeners.delete(listener);
                    };
                  },
                });
              };
              if (options.verifyHttpReady === false) {
                finalizeReady();
              } else {
                void waitForHttpReady(ready.url, deadlineMs, () => settled || stopped).then(
                  (reachable) => {
                    if (reachable) {
                      finalizeReady();
                    } else if (!settled) {
                      failStartup(
                        `${options.label} started at ${ready.url} but never became reachable over HTTP.`,
                      );
                    }
                  },
                );
              }
              break;
            }
          }
          if (!readyAnnounced && lineBuf.length > MAX_STDOUT_LINE_BYTES) {
            lineBuf = lineBuf.slice(lineBuf.length - MAX_STDOUT_LINE_BYTES);
          }
        }
      } catch (err) {
        if (!settled) return failStartup(err instanceof Error ? err.message : String(err));
      }
      if (!settled) {
        const [code, stderrText] = await Promise.all([proc.exited.catch(() => null), stderrDone]);
        const detail = stderrText.trim();
        failStartup(
          detail
            ? `Failed to start ${options.label}: ${detail}`
            : `${options.label} exited with status ${code ?? "unknown"} before ready.`,
        );
      }
    })();
  });
};

export const buildLocalServerEnv = (options: {
  readonly baseEnv?: Record<string, string | undefined>;
  readonly dbPath: string;
  readonly preferredPort: number;
  readonly webDistDir?: string;
  readonly skillsRoot?: string;
}): Record<string, string | undefined> => ({
  ...withToolPath(options.baseEnv ?? process.env),
  SCUTTLE_HOST: "127.0.0.1",
  SCUTTLE_PORT: String(options.preferredPort),
  SCUTTLE_PORT_FALLBACK: "1",
  SCUTTLE_DB_PATH: options.dbPath,
  SCUTTLE_SEED_CWD_PROJECT: "0",
  SCUTTLE_EXIT_ON_STDIN_EOF: "1",
  ...omitUndefined({
    SCUTTLE_WEB_DIST_DIR: options.webDistDir,
    SCUTTLE_ASTACK_DIR: options.skillsRoot,
  }),
});

export const startLocalServerSubprocess = (options: {
  readonly bunExecutable: string;
  readonly serverScript: string;
  readonly dbPath: string;
  readonly preferredPort: number;
  readonly webDistDir?: string;
  readonly skillsRoot?: string;
  readonly logDir?: string;
}): Promise<RunningDesktopServer> =>
  spawnManagedScuttleServer({
    cmd: [options.bunExecutable, options.serverScript],
    label: "Scuttle local server",
    env: buildLocalServerEnv(options),
    logDir: options.logDir,
  });
