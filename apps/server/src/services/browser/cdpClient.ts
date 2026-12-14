import { isRecord } from "../rowDecoders.ts";

type CdpEventListener = (params: Record<string, unknown>) => void;

interface PendingCall {
  readonly resolve: (value: Record<string, unknown>) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

export class CdpClient {
  private readonly ws: WebSocket;
  private readonly pending = new Map<number, PendingCall>();
  private readonly listeners = new Map<string, Set<CdpEventListener>>();
  private nextId = 1;
  private closed = false;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (event) => {
      const raw = typeof event.data === "string" ? event.data : "";
      if (!raw) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return;
      }
      if (!isRecord(parsed)) return;
      const id = parsed.id;
      if (typeof id === "number") {
        const call = this.pending.get(id);
        if (!call) return;
        this.pending.delete(id);
        clearTimeout(call.timer);
        if (isRecord(parsed.error)) {
          const message =
            typeof parsed.error.message === "string" ? parsed.error.message : "CDP command failed.";
          call.reject(new Error(message));
        } else {
          call.resolve(isRecord(parsed.result) ? parsed.result : {});
        }
        return;
      }
      const method = parsed.method;
      if (typeof method === "string") {
        const set = this.listeners.get(method);
        if (!set || set.size === 0) return;
        const params = isRecord(parsed.params) ? parsed.params : {};
        for (const listener of set) {
          try {
            listener(params);
          } catch {
            // Isolate listener errors.
          }
        }
      }
    });

    ws.addEventListener("close", () => {
      this.closed = true;
      for (const call of this.pending.values()) {
        clearTimeout(call.timer);
        call.reject(new Error("CDP WebSocket closed."));
      }
      this.pending.clear();
    });
  }

  static connect(wsUrl: string, timeoutMs = 10_000): Promise<CdpClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {}
        reject(new Error(`Timed out connecting to CDP at ${wsUrl}`));
      }, timeoutMs);
      ws.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          resolve(new CdpClient(ws));
        },
        { once: true },
      );
      ws.addEventListener(
        "error",
        () => {
          clearTimeout(timer);
          reject(new Error(`Failed to connect to CDP at ${wsUrl}`));
        },
        { once: true },
      );
    });
  }

  send<T extends Record<string, unknown> = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs = 15_000,
  ): Promise<T> {
    if (this.closed) {
      return Promise.reject(new Error(`CDP client is closed (cannot run ${method}).`));
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP command timed out: ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      });
      try {
        this.ws.send(JSON.stringify({ id, method, ...(params ? { params } : {}) }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  on(event: string, listener: CdpEventListener): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  }

  onDisconnect(listener: () => void): () => void {
    this.ws.addEventListener("close", listener, { once: true });
    return () => this.ws.removeEventListener("close", listener);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const call of this.pending.values()) {
      clearTimeout(call.timer);
      call.reject(new Error("CDP client closed."));
    }
    this.pending.clear();
    this.listeners.clear();
    try {
      this.ws.close();
    } catch {}
  }
}
