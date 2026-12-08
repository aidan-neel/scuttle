import { FlowWindow } from "./flow.ts";
import { codeBytes, Flags, type Frame, FrameType, MuxError, u32 } from "./frame.ts";

/** What a stream needs from its session. */
export interface StreamHost {
  readonly flush: () => void;
  readonly sendFrame: (frame: Frame) => void;
  readonly closed: (stream: MuxStream) => void;
}

interface PendingWrite {
  readonly data: Uint8Array;
  offset: number;
  readonly resolve: () => void;
  readonly reject: (error: Error) => void;
}

export interface Pulled {
  readonly frame: Frame;
  readonly settle: () => void;
}

const EMPTY = new Uint8Array(0);

const concat = (chunks: ReadonlyArray<Uint8Array>, total: number): Uint8Array => {
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
};

export class MuxStream {
  readonly id: number;
  readonly #host: StreamHost;
  readonly #send: FlowWindow;
  readonly #recv: FlowWindow;
  readonly #queue: PendingWrite[] = [];
  readonly #buffer: Uint8Array[] = [];
  #buffered = 0;
  #endRequested = false;
  #endPromise: Promise<void> | null = null;
  #endResolve: (() => void) | null = null;
  #finSent = false;
  #remoteEnded = false;
  #error: MuxError | null = null;
  #wake: (() => void) | null = null;

  constructor(id: number, host: StreamHost, window: number) {
    this.id = id;
    this.#host = host;
    this.#send = new FlowWindow(window);
    this.#recv = new FlowWindow(window);
  }

  get sendWindow(): number {
    return this.#send.available;
  }

  get receiveWindow(): number {
    return this.#recv.available;
  }

  get localEnded(): boolean {
    return this.#endRequested;
  }

  get remoteEnded(): boolean {
    return this.#remoteEnded;
  }

  get isClosed(): boolean {
    return this.#error !== null || (this.#finSent && this.#remoteEnded);
  }

  write(data: Uint8Array): Promise<void> {
    if (this.#error) return Promise.reject(this.#error);
    if (this.#endRequested)
      return Promise.reject(new MuxError("STREAM_CLOSED", `stream ${this.id} was ended locally`));
    if (data.length === 0) return Promise.resolve();
    const copy = data.slice();
    return new Promise<void>((resolve, reject) => {
      this.#queue.push({ data: copy, offset: 0, resolve, reject });
      this.#host.flush();
    });
  }

  /** Half-closes the sending side once queued data has gone out. Idempotent. */
  end(): Promise<void> {
    if (this.#endPromise) return this.#endPromise;
    if (this.#error) return Promise.reject(this.#error);
    this.#endRequested = true;
    this.#endPromise = new Promise<void>((resolve) => {
      this.#endResolve = resolve;
    });
    this.#host.flush();
    return this.#endPromise;
  }

  /** Returns everything buffered so far and hands that much window back to the sender. */
  read(): Uint8Array {
    const data = concat(this.#buffer, this.#buffered);
    this.#buffer.length = 0;
    this.#buffered = 0;
    if (data.length > 0 && !this.#remoteEnded && this.#error === null) {
      this.#recv.increase(data.length);
      this.#host.sendFrame({
        type: FrameType.WINDOW_UPDATE,
        flags: 0,
        streamId: this.id,
        payload: u32(data.length),
      });
    }
    return data;
  }

  /** Reads until the peer ends the stream. Rejects if the stream is reset. */
  async readAll(): Promise<Uint8Array> {
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const chunk = this.read();
      chunks.push(chunk);
      total += chunk.length;
      if (this.#error) throw this.#error;
      if (this.#remoteEnded && this.#buffered === 0) return concat(chunks, total);
      await new Promise<void>((resolve) => {
        this.#wake = resolve;
      });
    }
  }

  reset(code: MuxError["code"] = "STREAM_RESET"): void {
    if (this.isClosed) return;
    this.#host.sendFrame({
      type: FrameType.RST,
      flags: 0,
      streamId: this.id,
      payload: codeBytes(code),
    });
    this.fail(new MuxError("STREAM_RESET", `stream ${this.id} was reset locally`));
  }

  /** Next DATA frame within `limit` bytes of connection window, or null when blocked or idle. */
  pull(limit: number): Pulled | null {
    if (this.#error || this.#finSent) return null;
    const head = this.#queue[0];
    if (head) {
      const take = Math.min(limit, this.#send.available, head.data.length - head.offset);
      if (take <= 0) return null;
      const payload = head.data.subarray(head.offset, head.offset + take);
      head.offset += take;
      this.#send.consume(take);
      const finished = head.offset === head.data.length ? this.#queue.shift() : undefined;
      const fin = finished !== undefined && this.#queue.length === 0 && this.#endRequested;
      if (fin) this.#finSent = true;
      return {
        frame: { type: FrameType.DATA, flags: fin ? Flags.FIN : 0, streamId: this.id, payload },
        settle: () => {
          finished?.resolve();
          if (fin) this.#afterFin();
        },
      };
    }
    if (!this.#endRequested) return null;
    this.#finSent = true;
    return {
      frame: { type: FrameType.DATA, flags: Flags.FIN, streamId: this.id, payload: EMPTY },
      settle: () => this.#afterFin(),
    };
  }

  #afterFin(): void {
    this.#endResolve?.();
    if (this.isClosed) this.#host.closed(this);
  }

  /** Handles a DATA frame for this stream. Throws a MuxError for connection-level violations. */
  receive(payload: Uint8Array, fin: boolean): void {
    if (this.#error) return;
    if (this.#remoteEnded) {
      this.reset("STREAM_CLOSED");
      return;
    }
    this.#recv.consume(payload.length);
    if (payload.length > 0) {
      this.#buffer.push(payload);
      this.#buffered += payload.length;
    }
    if (fin) this.#remoteEnded = true;
    this.#notify();
    if (this.isClosed) this.#host.closed(this);
  }

  windowUpdate(increment: number): void {
    if (this.#error) return;
    this.#send.increase(increment);
  }

  /** Fails every pending write and reader; the stream is closed from then on. */
  fail(error: MuxError): void {
    if (this.#error) return;
    this.#error = error;
    for (const pending of this.#queue.splice(0)) pending.reject(error);
    this.#endResolve?.();
    this.#notify();
    this.#host.closed(this);
  }

  #notify(): void {
    const wake = this.#wake;
    this.#wake = null;
    wake?.();
  }
}
