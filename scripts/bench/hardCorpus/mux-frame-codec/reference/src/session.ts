import { FrameDecoder } from "./decoder.ts";
import { FlowWindow } from "./flow.ts";
import {
  codeBytes,
  codeOf,
  DEFAULT_MAX_FRAME_SIZE,
  DEFAULT_WINDOW,
  encodeFrame,
  Flags,
  type Frame,
  FrameType,
  MuxError,
  readU32,
  u32,
} from "./frame.ts";
import { MuxStream, type StreamHost } from "./stream.ts";

export interface SessionOptions {
  readonly role: "client" | "server";
  readonly send: (bytes: Uint8Array) => void;
  readonly initialWindow?: number;
  readonly maxFrameSize?: number;
  readonly onStream?: (stream: MuxStream) => void;
}

/**
 * One side of a multiplexed connection. Clients open odd stream ids, servers even ones. The
 * connection receive window is handed back as soon as data is buffered, because each stream's
 * own window already bounds its buffer; a stream nobody reads can then never starve the others.
 */
export class Session {
  readonly #options: SessionOptions;
  readonly #window: number;
  readonly #maxFrameSize: number;
  readonly #decoder: FrameDecoder;
  readonly #streams = new Map<number, MuxStream>();
  readonly #sendWindow: FlowWindow;
  readonly #recvWindow: FlowWindow;
  readonly #pings = new Map<string, () => void>();
  #nextId: number;
  #lastPeerId = 0;
  #flushing = false;
  #closeError: MuxError | null = null;

  constructor(options: SessionOptions) {
    this.#options = options;
    this.#window = options.initialWindow ?? DEFAULT_WINDOW;
    this.#maxFrameSize = options.maxFrameSize ?? DEFAULT_MAX_FRAME_SIZE;
    this.#decoder = new FrameDecoder({ maxFrameSize: this.#maxFrameSize });
    this.#sendWindow = new FlowWindow(this.#window);
    this.#recvWindow = new FlowWindow(this.#window);
    this.#nextId = options.role === "client" ? 1 : 2;
  }

  get isClosed(): boolean {
    return this.#closeError !== null;
  }

  get closeError(): MuxError | null {
    return this.#closeError;
  }

  get sendWindow(): number {
    return this.#sendWindow.available;
  }

  get activeStreams(): number {
    return this.#streams.size;
  }

  openStream(): MuxStream {
    if (this.#closeError) throw this.#closeError;
    const stream = this.#createStream(this.#nextId);
    this.#nextId += 2;
    this.#emit({ type: FrameType.DATA, flags: 0, streamId: stream.id, payload: new Uint8Array(0) });
    return stream;
  }

  ping(): Promise<void> {
    if (this.#closeError) return Promise.reject(this.#closeError);
    const payload = crypto.getRandomValues(new Uint8Array(8));
    return new Promise<void>((resolve) => {
      this.#pings.set(Buffer.from(payload).toString("hex"), resolve);
      this.#emit({ type: FrameType.PING, flags: 0, streamId: 0, payload });
    });
  }

  /** Feeds bytes from the transport. Protocol violations close the session with GOAWAY. */
  receive(chunk: Uint8Array): void {
    if (this.#closeError) return;
    try {
      for (const frame of this.#decoder.push(chunk)) {
        this.#handle(frame);
        if (this.#closeError) return;
      }
    } catch (error) {
      if (!(error instanceof MuxError)) throw error;
      this.close(error);
    }
  }

  close(error = new MuxError("SESSION_CLOSED", "session closed locally")): void {
    if (this.#closeError) return;
    this.#emit({
      type: FrameType.GOAWAY,
      flags: 0,
      streamId: 0,
      payload: new Uint8Array([...u32(this.#lastPeerId), ...codeBytes(error.code)]),
    });
    this.#shutdown(error);
  }

  #shutdown(error: MuxError): void {
    this.#closeError = error;
    for (const stream of this.#streams.values()) stream.fail(error);
    this.#streams.clear();
  }

  #createStream(id: number): MuxStream {
    const host: StreamHost = {
      flush: () => this.#flush(),
      sendFrame: (frame) => this.#emit(frame),
      closed: (stream) => {
        if (this.#streams.get(stream.id) === stream) this.#streams.delete(stream.id);
      },
    };
    const stream = new MuxStream(id, host, this.#window);
    this.#streams.set(id, stream);
    return stream;
  }

  #emit(frame: Frame): void {
    if (this.#closeError) return;
    this.#options.send(encodeFrame(frame));
  }

  #flush(): void {
    if (this.#flushing || this.#closeError) return;
    this.#flushing = true;
    try {
      let progressed = true;
      while (progressed && !this.#closeError) {
        progressed = false;
        for (const stream of this.#streams.values()) {
          const pulled = stream.pull(Math.min(this.#maxFrameSize, this.#sendWindow.available));
          if (!pulled) continue;
          this.#sendWindow.consume(pulled.frame.payload.length);
          this.#emit(pulled.frame);
          pulled.settle();
          progressed = true;
        }
      }
    } finally {
      this.#flushing = false;
    }
  }

  #isPeerId(id: number): boolean {
    return id % 2 === (this.#options.role === "client" ? 0 : 1);
  }

  #handle(frame: Frame): void {
    switch (frame.type) {
      case FrameType.DATA:
        return this.#onData(frame);
      case FrameType.WINDOW_UPDATE:
        return this.#onWindowUpdate(frame);
      case FrameType.RST:
        this.#streams
          .get(frame.streamId)
          ?.fail(
            new MuxError(
              "STREAM_RESET",
              `peer reset stream ${frame.streamId} (${codeOf(readU32(frame.payload))})`,
            ),
          );
        return;
      case FrameType.PING:
        return this.#onPing(frame);
      case FrameType.GOAWAY:
        return this.#shutdown(
          new MuxError("SESSION_CLOSED", `peer sent GOAWAY (${codeOf(readU32(frame.payload, 4))})`),
        );
      default:
        return;
    }
  }

  #onData(frame: Frame): void {
    const id = frame.streamId;
    if (id === 0) throw new MuxError("PROTOCOL", "DATA on stream 0");
    const length = frame.payload.length;
    this.#recvWindow.consume(length);
    let stream = this.#streams.get(id);
    if (!stream) {
      if (!this.#isPeerId(id) && id >= this.#nextId)
        throw new MuxError("PROTOCOL", `peer used unopened local stream id ${id}`);
      if (this.#isPeerId(id) && id > this.#lastPeerId) {
        this.#lastPeerId = id;
        stream = this.#createStream(id);
        this.#options.onStream?.(stream);
      } else {
        this.#refund(length);
        this.#emit({
          type: FrameType.RST,
          flags: 0,
          streamId: id,
          payload: codeBytes("STREAM_CLOSED"),
        });
        return;
      }
    }
    stream.receive(frame.payload, (frame.flags & Flags.FIN) !== 0);
    this.#refund(length);
  }

  #refund(length: number): void {
    if (length === 0) return;
    this.#recvWindow.increase(length);
    this.#emit({ type: FrameType.WINDOW_UPDATE, flags: 0, streamId: 0, payload: u32(length) });
  }

  #onWindowUpdate(frame: Frame): void {
    const increment = readU32(frame.payload) & 0x7fff_ffff;
    if (frame.streamId === 0) this.#sendWindow.increase(increment);
    else if (increment === 0) throw new MuxError("PROTOCOL", "window increment must be positive");
    else this.#streams.get(frame.streamId)?.windowUpdate(increment);
    this.#flush();
  }

  #onPing(frame: Frame): void {
    if ((frame.flags & Flags.ACK) !== 0) {
      const key = Buffer.from(frame.payload).toString("hex");
      this.#pings.get(key)?.();
      this.#pings.delete(key);
      return;
    }
    this.#emit({ type: FrameType.PING, flags: Flags.ACK, streamId: 0, payload: frame.payload });
  }
}
