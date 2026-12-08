import { DEFAULT_MAX_FRAME_SIZE, type Frame, HEADER_SIZE, MuxError, readU32 } from "./frame.ts";

/** Turns a byte stream into frames. */
export class FrameDecoder {
  readonly #maxFrameSize: number;
  #buffer = new Uint8Array(0);

  constructor(options: { readonly maxFrameSize?: number } = {}) {
    this.#maxFrameSize = options.maxFrameSize ?? DEFAULT_MAX_FRAME_SIZE;
  }

  push(chunk: Uint8Array): Frame[] {
    const frames: Frame[] = [];
    if (this.#buffer.length === 0 && this.#complete(chunk)) {
      const length = (chunk[0]! << 16) | (chunk[1]! << 8) | chunk[2]!;
      if (chunk.length === HEADER_SIZE + length) {
        this.#check(length);
        return [this.#frame(chunk, length)];
      }
    }
    const merged = new Uint8Array(this.#buffer.length + chunk.length);
    merged.set(this.#buffer);
    merged.set(chunk, this.#buffer.length);
    this.#buffer = merged;
    while (this.#complete(this.#buffer)) {
      const length = (this.#buffer[0]! << 16) | (this.#buffer[1]! << 8) | this.#buffer[2]!;
      this.#check(length);
      frames.push(this.#frame(this.#buffer, length));
      this.#buffer = this.#buffer.slice(HEADER_SIZE + length);
    }
    return frames;
  }

  #complete(bytes: Uint8Array): boolean {
    if (bytes.length < HEADER_SIZE) return false;
    const length = (bytes[0]! << 16) | (bytes[1]! << 8) | bytes[2]!;
    return bytes.length >= HEADER_SIZE + length;
  }

  #check(length: number): void {
    if (length > this.#maxFrameSize)
      throw new MuxError(
        "FRAME_TOO_LARGE",
        `frame of ${length} bytes exceeds ${this.#maxFrameSize}`,
      );
  }

  #frame(bytes: Uint8Array, length: number): Frame {
    return {
      type: bytes[3]!,
      flags: bytes[4]!,
      streamId: readU32(bytes, 5),
      payload: bytes.subarray(HEADER_SIZE, HEADER_SIZE + length),
    };
  }
}
