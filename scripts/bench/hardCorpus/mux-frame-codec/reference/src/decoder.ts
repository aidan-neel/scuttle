import {
  DEFAULT_MAX_FRAME_SIZE,
  type Frame,
  FrameType,
  HEADER_SIZE,
  MuxError,
  readU32,
} from "./frame.ts";

const FIXED_SIZES: ReadonlyMap<number, number> = new Map([
  [FrameType.WINDOW_UPDATE, 4],
  [FrameType.RST, 4],
  [FrameType.PING, 8],
  [FrameType.GOAWAY, 8],
]);

/**
 * Turns an arbitrary byte stream into frames. Chunks may split or coalesce frames anywhere. Work
 * is linear in the bytes pushed, and an oversized frame is rejected as soon as its header is read.
 */
export class FrameDecoder {
  readonly #maxFrameSize: number;
  readonly #header = new Uint8Array(HEADER_SIZE);
  #headerFill = 0;
  #payload: Uint8Array | null = null;
  #payloadFill = 0;
  #type = 0;
  #flags = 0;
  #streamId = 0;
  #failure: MuxError | null = null;

  constructor(options: { readonly maxFrameSize?: number } = {}) {
    this.#maxFrameSize = options.maxFrameSize ?? DEFAULT_MAX_FRAME_SIZE;
  }

  push(chunk: Uint8Array): Frame[] {
    if (this.#failure) throw this.#failure;
    const frames: Frame[] = [];
    let offset = 0;
    while (offset < chunk.length) {
      if (this.#payload === null) {
        const take = Math.min(HEADER_SIZE - this.#headerFill, chunk.length - offset);
        this.#header.set(chunk.subarray(offset, offset + take), this.#headerFill);
        this.#headerFill += take;
        offset += take;
        if (this.#headerFill < HEADER_SIZE) break;
        this.#startPayload();
      } else {
        const take = Math.min(this.#payload.length - this.#payloadFill, chunk.length - offset);
        this.#payload.set(chunk.subarray(offset, offset + take), this.#payloadFill);
        this.#payloadFill += take;
        offset += take;
      }
      if (this.#payload !== null && this.#payloadFill === this.#payload.length) {
        frames.push({
          type: this.#type,
          flags: this.#flags,
          streamId: this.#streamId,
          payload: this.#payload,
        });
        this.#payload = null;
        this.#headerFill = 0;
      }
    }
    return frames;
  }

  #startPayload(): void {
    const h = this.#header;
    const length = (h[0]! << 16) | (h[1]! << 8) | h[2]!;
    this.#type = h[3]!;
    this.#flags = h[4]!;
    this.#streamId = readU32(h, 5) & 0x7fff_ffff;
    if (length > this.#maxFrameSize)
      this.#fail("FRAME_TOO_LARGE", `frame of ${length} bytes exceeds ${this.#maxFrameSize}`);
    const fixed = FIXED_SIZES.get(this.#type);
    if (fixed !== undefined && length !== fixed)
      this.#fail("FRAME_SIZE", `frame type ${this.#type} must carry ${fixed} bytes, not ${length}`);
    this.#payload = new Uint8Array(length);
    this.#payloadFill = 0;
  }

  #fail(code: MuxError["code"], message: string): never {
    this.#failure = new MuxError(code, message);
    throw this.#failure;
  }
}
