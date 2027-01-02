import type { Subprocess } from "bun";
import { errorMessage, isObject } from "./guards.ts";
import { ABORTED_RUN_WAIT_MS, terminateProcess } from "./processTermination.ts";
import { type OnProviderStarted, type ProviderTree, superviseProvider } from "./providerTree.ts";
import { trackWorker } from "./workerProcesses.ts";
import { isBatchLauncher, resolveSpawnTarget } from "./windowsSpawn.ts";

interface JsonRpcNotification {
  readonly method: string;
  readonly params: unknown;
}

interface JsonRpcIncomingRequest {
  readonly id: string | number;
  readonly method: string;
  readonly params: unknown;
}

interface StdioJsonRpcOptions {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  readonly env?: Record<string, string | undefined>;
  readonly replaceEnv?: boolean;
  readonly onNotification?: (notification: JsonRpcNotification) => void;
  readonly onRequest?: (request: JsonRpcIncomingRequest) => Promise<unknown>;
  readonly onStderr?: (text: string) => void;
  readonly onStarted?: OnProviderStarted | undefined;
  readonly killTreeOnFinish?: boolean | undefined;
}

const summarizeStderr = (stderr: string): string => {
  const lines = stderr
    .replace(/\r/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length === 0) return "";
  const kept: string[] = [];
  let length = 0;
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = lines[index]!;
    if (kept.length > 0 && length + line.length + 1 > 400) break;
    kept.unshift(line);
    length += line.length + 1;
  }
  return kept.join(" ");
};

export class JsonRpcResponseError extends Error {
  constructor(
    message: string,
    readonly code: number | undefined,
    readonly detail?: string,
  ) {
    super(message);
    this.name = "JsonRpcResponseError";
  }
}

interface PendingRpcCall {
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: Error) => void;
  readonly timer?: ReturnType<typeof setTimeout>;
}

export const readLines = async (
  reader: {
    readonly read: () => Promise<{
      readonly done: boolean;
      readonly value?: Uint8Array | undefined;
    }>;
  },
  onLine: (line: string) => void,
  mode: "trim" | "raw" = "trim",
): Promise<string> => {
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) return mode === "raw" ? buffer + decoder.decode() : buffer.trim();

    buffer += decoder.decode(value, { stream: true });
    let start = 0;
    let newlineIdx = buffer.indexOf("\n");
    while (newlineIdx !== -1) {
      const raw = buffer.slice(start, newlineIdx + 1);
      const line = mode === "raw" ? raw : raw.trim();
      start = newlineIdx + 1;
      if (line.length > 0) onLine(line);
      newlineIdx = buffer.indexOf("\n", start);
    }
    buffer = buffer.slice(start);
  }
};

export class StdioJsonRpcProcess {
  private readonly proc: Subprocess<"pipe", "pipe", "pipe">;
  private readonly tree: ProviderTree;
  private readonly runsBehindLauncher: boolean;
  private readonly killTreeOnFinish: boolean;
  private readonly pending = new Map<string, PendingRpcCall>();
  private nextId = 1;
  private closed = false;
  private stderrTail = "";

  constructor(private readonly options: StdioJsonRpcOptions) {
    const mergedEnv: Record<string, string> = {};
    if (!options.replaceEnv) {
      for (const [key, value] of Object.entries(process.env)) {
        if (value !== undefined) mergedEnv[key] = value;
      }
    }
    if (options.env) {
      for (const [key, value] of Object.entries(options.env)) {
        if (value === undefined) delete mergedEnv[key];
        else mergedEnv[key] = value;
      }
    }

    const target = resolveSpawnTarget(options.command, options.args);
    this.proc = Bun.spawn([target.command, ...target.args], {
      cwd: options.cwd,
      env: mergedEnv,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      detached: process.platform !== "win32",
      windowsHide: true,
    });

    this.runsBehindLauncher = isBatchLauncher(target.command);
    this.killTreeOnFinish = Boolean(options.killTreeOnFinish);
    this.tree = superviseProvider(this.proc, { killTreeOnExit: options.killTreeOnFinish });
    options.onStarted?.(this.tree);
    trackWorker(this.proc, options.env?.SCUTTLE_DELEGATION_ID);
    const drained = this.readStdout();
    void this.readStderr();
    void this.proc.exited.then(async (code) => {
      this.closed = true;
      // A cancelled prompt's final response can already be buffered when the process exits.
      if (this.pending.size) await Promise.race([drained, Bun.sleep(50)]);
      const summary = summarizeStderr(this.stderrTail);
      const err = new Error(
        `Process "${options.command}" exited with code ${code}${summary ? `: ${summary}` : ""}`,
      );
      for (const [id, call] of this.pending.entries()) {
        if (call.timer !== undefined) clearTimeout(call.timer);
        call.reject(err);
        this.pending.delete(id);
      }
    });
  }

  get exited(): Promise<number> {
    return this.proc.exited;
  }

  get stderr(): string {
    return this.stderrTail;
  }

  private writeJson(payload: unknown): void {
    if (this.closed) return;
    const line = `${JSON.stringify(payload)}\n`;
    void this.proc.stdin.write(line);
  }

  request(method: string, params?: unknown, timeoutMs: number | null = 45_000): Promise<unknown> {
    if (this.closed) {
      return Promise.reject(new Error(`RPC process "${this.options.command}" is already closed.`));
    }
    const id = this.nextId++;
    const key = String(id);
    return new Promise((resolve, reject) => {
      const timer =
        timeoutMs === null
          ? undefined
          : setTimeout(() => {
              this.pending.delete(key);
              reject(new Error(`RPC request "${method}" timed out after ${timeoutMs}ms.`));
            }, timeoutMs);

      this.pending.set(key, { resolve, reject, ...(timer !== undefined ? { timer } : {}) });
      this.writeJson({
        jsonrpc: "2.0",
        id,
        method,
        ...(params !== undefined ? { params } : {}),
      });
    });
  }

  notify(method: string, params?: unknown): void {
    this.writeJson({
      jsonrpc: "2.0",
      method,
      ...(params !== undefined ? { params } : {}),
    });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    const timer = setTimeout(() => this.kill(), 1_000);
    try {
      this.proc.stdin.end();
      await this.exited;
    } finally {
      clearTimeout(timer);
      this.kill();
      if (this.killTreeOnFinish) {
        await Promise.race([this.tree.ended, Bun.sleep(ABORTED_RUN_WAIT_MS)]);
      }
    }
  }

  /** Ends the provider after its work is done. Processes it started for the user keep running. */
  kill(): void {
    if (!this.closeStdin()) return;
    // Ending a cmd.exe launcher alone would leave the provider behind it running.
    if (this.runsBehindLauncher || this.killTreeOnFinish) void this.tree.stop();
    else terminateProcess(this.proc);
  }

  /**
   * `kill` for the end of a turn. On Windows a process locks its folder until it is gone, which it
   * soon is, so this waits for that. Elsewhere nothing is locked, and a slow exit must not delay
   * the turn unless the tree has to be killed.
   */
  async finish(): Promise<void> {
    this.kill();
    if (process.platform !== "win32" && !this.killTreeOnFinish) return;
    await Promise.race([this.tree.ended, Bun.sleep(ABORTED_RUN_WAIT_MS)]);
  }

  /** Ends the provider and everything it started. */
  abort(): void {
    this.closeStdin();
    void this.tree.stop();
  }

  private closeStdin(): boolean {
    if (this.closed) return false;
    this.closed = true;
    try {
      this.proc.stdin.end();
    } catch {
      // Ignore already-closed stdin.
    }
    return true;
  }

  private async readStdout(): Promise<void> {
    try {
      const trailing = await readLines(this.proc.stdout.getReader(), (line) =>
        this.handleLine(line),
      );
      if (trailing.length > 0) this.handleLine(trailing);
    } catch {
      // Stream ended.
    }
  }

  private async readStderr(): Promise<void> {
    const reader = this.proc.stderr.getReader();
    const decoder = new TextDecoder();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = decoder.decode(value, { stream: true });
        this.stderrTail = (this.stderrTail + chunk).slice(-4096);
        this.options.onStderr?.(chunk);
      }
    } catch {
      // Stream ended.
    }
  }

  private handleLine(line: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return;
    }
    if (!isObject(parsed)) return;

    const id = typeof parsed.id === "string" || typeof parsed.id === "number" ? parsed.id : null;
    const method = typeof parsed.method === "string" ? parsed.method : null;

    if (id !== null && method === null) {
      const key = String(id);
      const call = this.pending.get(key);
      if (!call) return;
      if (call.timer !== undefined) clearTimeout(call.timer);
      this.pending.delete(key);
      if ("error" in parsed && parsed.error !== undefined) {
        const errObj = isObject(parsed.error) ? parsed.error : undefined;
        const msg =
          typeof errObj?.message === "string" ? errObj.message : JSON.stringify(parsed.error);
        const code = typeof errObj?.code === "number" ? errObj.code : undefined;
        const detail = typeof errObj?.data === "string" ? errObj.data : undefined;
        call.reject(new JsonRpcResponseError(msg, code, detail));
      } else {
        call.resolve(parsed.result);
      }
      return;
    }

    if (method === null) return;

    if (id === null) {
      this.options.onNotification?.({ method, params: parsed.params });
      return;
    }

    if (!this.options.onRequest) {
      this.writeJson({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not handled: ${method}` },
      });
      return;
    }

    void this.options
      .onRequest({ id, method, params: parsed.params })
      .then((result) => {
        this.writeJson({ jsonrpc: "2.0", id, result });
      })
      .catch((error: unknown) => {
        this.writeJson({
          jsonrpc: "2.0",
          id,
          error: { code: -32000, message: errorMessage(error) },
        });
      });
  }
}
