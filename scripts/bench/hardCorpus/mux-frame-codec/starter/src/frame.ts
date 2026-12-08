export const FrameType = {
  DATA: 0,
  WINDOW_UPDATE: 1,
  RST: 2,
  PING: 3,
  GOAWAY: 4,
} as const;

export const Flags = { FIN: 0x1, ACK: 0x2 } as const;

export const HEADER_SIZE = 9;
export const MAX_PAYLOAD = 2 ** 24 - 1;
export const MAX_STREAM_ID = 2 ** 31 - 1;
export const MAX_WINDOW = 2 ** 31 - 1;
export const DEFAULT_WINDOW = 65_535;
export const DEFAULT_MAX_FRAME_SIZE = 16_384;

export interface Frame {
  readonly type: number;
  readonly flags: number;
  readonly streamId: number;
  readonly payload: Uint8Array;
}

export type ErrorCode =
  | "PROTOCOL"
  | "FRAME_TOO_LARGE"
  | "FRAME_SIZE"
  | "FLOW_CONTROL"
  | "STREAM_CLOSED"
  | "STREAM_RESET"
  | "SESSION_CLOSED";

/** Wire numbers for error codes carried by RST and GOAWAY frames. */
export const CODE_NUMBERS: Readonly<Record<ErrorCode, number>> = {
  PROTOCOL: 1,
  FRAME_TOO_LARGE: 2,
  FRAME_SIZE: 3,
  FLOW_CONTROL: 4,
  STREAM_CLOSED: 5,
  STREAM_RESET: 6,
  SESSION_CLOSED: 7,
};

export class MuxError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = "MuxError";
    this.code = code;
  }
}

export const encodeFrame = (frame: Frame): Uint8Array => {
  const length = frame.payload.length;
  if (length > MAX_PAYLOAD) throw new MuxError("FRAME_TOO_LARGE", `payload of ${length} bytes`);
  if (!Number.isInteger(frame.streamId) || frame.streamId < 0 || frame.streamId > MAX_STREAM_ID)
    throw new RangeError(`invalid stream id ${frame.streamId}`);
  const out = new Uint8Array(HEADER_SIZE + length);
  const view = new DataView(out.buffer);
  out[0] = (length >>> 16) & 0xff;
  out[1] = (length >>> 8) & 0xff;
  out[2] = length & 0xff;
  out[3] = frame.type & 0xff;
  out[4] = frame.flags & 0xff;
  view.setUint32(5, frame.streamId);
  out.set(frame.payload, HEADER_SIZE);
  return out;
};

export const u32 = (value: number): Uint8Array => {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value);
  return out;
};

export const readU32 = (bytes: Uint8Array, offset = 0): number =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset);

export const codeBytes = (code: ErrorCode): Uint8Array => u32(CODE_NUMBERS[code]);

export const codeOf = (value: number): ErrorCode =>
  (Object.keys(CODE_NUMBERS) as ErrorCode[]).find((code) => CODE_NUMBERS[code] === value) ??
  "PROTOCOL";
