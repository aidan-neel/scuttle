import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";
import {
  type DeviceEnvironment,
  isProcessAlive,
  reserveLoopbackPort,
  waitForHttp,
} from "./deviceProcess.ts";

const HUB_READY_TIMEOUT_MS = 30_000;
const STOP_GRACE_MS = 3_000;
const OUTPUT_TAIL_CHARS = 2_000;

export const HUB_TOKEN_PATTERN = /\btoken=([\w.~-]+)/;

const HubStateFile = Schema.Struct({
  pid: Schema.Int,
  port: Schema.Int,
  entryPath: Schema.String,
});
const decodeHubState = Schema.decodeUnknownOption(Schema.fromJsonString(HubStateFile));

export interface LocalHubProcess {
  readonly proc: Bun.Subprocess<"ignore", "pipe", "pipe">;
  readonly origin: string;
  readonly token: string;
  readonly port: number;
}

export interface SpawnHubOptions {
  readonly nodePath: string;
  readonly entryPath: string;
  readonly stateDir: string;
  readonly statePath: string;
  readonly env: DeviceEnvironment;
  readonly androidOnly: boolean;
}

export const redactHubOutput = (line: string) =>
  line.replace(HUB_TOKEN_PATTERN, "token=<redacted>");

export const hubArgs = (entryPath: string, port: number, androidOnly: boolean) => [
  entryPath,
  "--port",
  String(port),
  "--host",
  "127.0.0.1",
  "--require-token",
  "--hide-sidebar",
  "--hide-boot-device",
  ...(androidOnly ? ["--platform", "android"] : []),
];

const processCommand = (pid: number): string => {
  const result = Bun.spawnSync(["ps", "-o", "command=", "-p", String(pid)], {
    stdout: "pipe",
    stderr: "ignore",
  });
  return result.success ? result.stdout.toString() : "";
};

/** Stops a hub an earlier server left running, when its recorded process still runs our entry. */
export const reapStaleHub = (statePath: string): boolean => {
  let raw: string;
  try {
    raw = NodeFS.readFileSync(statePath, "utf8");
  } catch {
    return false;
  }
  NodeFS.rmSync(statePath, { force: true });
  const state = decodeHubState(raw);
  if (state._tag === "None" || !isProcessAlive(state.value.pid)) return false;
  if (!processCommand(state.value.pid).includes(state.value.entryPath)) return false;
  try {
    process.kill(state.value.pid, "SIGTERM");
    return true;
  } catch {
    return false;
  }
};

const watchOutput = (
  stream: ReadableStream<Uint8Array>,
  onLine: (line: string) => void,
): Promise<void> =>
  (async () => {
    const decoder = new TextDecoder();
    let pending = "";
    for await (const chunk of stream) {
      pending += decoder.decode(chunk, { stream: true });
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() ?? "";
      for (const line of lines) onLine(line);
    }
    if (pending.length > 0) onLine(pending);
  })().catch(() => undefined);

const deadline = <A>(promise: Promise<A>, ms: number) =>
  Promise.race([promise, Bun.sleep(ms).then(() => null)]);

export const spawnLocalHub = async (options: SpawnHubOptions): Promise<LocalHubProcess> => {
  reapStaleHub(options.statePath);
  NodeFS.mkdirSync(options.stateDir, { recursive: true, mode: 0o700 });
  const port = await reserveLoopbackPort();
  const origin = `http://127.0.0.1:${port}`;
  const proc = Bun.spawn(
    [options.nodePath, ...hubArgs(options.entryPath, port, options.androidOnly)],
    {
      cwd: options.stateDir,
      env: {
        ...options.env,
        EXPO_DEVICE_HUB_STATE_DIR: options.stateDir,
        FORCE_COLOR: "0",
        NO_COLOR: "1",
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      windowsHide: true,
    },
  );

  let tail = "";
  let resolveToken: (token: string) => void = () => undefined;
  const announced = new Promise<string>((resolve) => {
    resolveToken = resolve;
  });
  const onLine = (line: string) => {
    const token = HUB_TOKEN_PATTERN.exec(line)?.[1];
    if (token !== undefined) resolveToken(token);
    tail = `${tail}${redactHubOutput(line)}\n`.slice(-OUTPUT_TAIL_CHARS);
  };
  void watchOutput(proc.stdout, onLine);
  void watchOutput(proc.stderr, onLine);

  const fail = async (reason: string): Promise<never> => {
    await stopProcess(proc);
    throw new Error(`${reason}${tail.trim() ? `\n${tail.trim()}` : ""}`);
  };

  const ready = await waitForHttp(
    `${origin}/readyz`,
    HUB_READY_TIMEOUT_MS,
    () => proc.exitCode === null,
  );
  if (!ready) {
    return await fail(
      proc.exitCode === null
        ? `The device hub did not answer within ${HUB_READY_TIMEOUT_MS / 1000} seconds.`
        : `The device hub exited with code ${proc.exitCode} before it was ready.`,
    );
  }
  const token = await deadline(announced, HUB_READY_TIMEOUT_MS);
  if (token === null) return await fail("The device hub did not print its session token.");

  const state = { pid: proc.pid, port, entryPath: options.entryPath };
  NodeFS.mkdirSync(NodePath.dirname(options.statePath), { recursive: true });
  NodeFS.writeFileSync(options.statePath, JSON.stringify(state), { mode: 0o600 });

  return { proc, origin, token, port };
};

export const stopProcess = async (proc: Bun.Subprocess): Promise<void> => {
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  proc.kill("SIGTERM");
  const exited = await deadline(proc.exited, STOP_GRACE_MS);
  if (exited === null) {
    proc.kill("SIGKILL");
    await proc.exited;
  }
};

export const stopLocalHub = async (hub: LocalHubProcess, statePath: string): Promise<void> => {
  await stopProcess(hub.proc);
  NodeFS.rmSync(statePath, { force: true });
};
