import { describe, expect, test } from "bun:test";
import {
  encodeFrame,
  Flags,
  FlowWindow,
  type Frame,
  FrameDecoder,
  FrameType,
  MAX_WINDOW,
  MuxError,
} from "../src/index.ts";
import { randomBytes, rng } from "./harness.ts";

const frame = (
  streamId: number,
  payload: number[] | Uint8Array,
  type: number = FrameType.DATA,
  flags = 0,
): Frame => ({
  type,
  flags,
  streamId,
  payload: payload instanceof Uint8Array ? payload : new Uint8Array(payload),
});

const codeOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    if (error instanceof MuxError) return error.code;
    throw error;
  }
  return "no error";
};

const plain = (frames: ReadonlyArray<Frame>) =>
  frames.map((f) => ({
    type: f.type,
    flags: f.flags,
    streamId: f.streamId,
    payload: [...f.payload],
  }));

describe("framing", () => {
  test("encodes the 9-byte big-endian header exactly", () => {
    expect([...encodeFrame(frame(0x01020304, [9, 8, 7], FrameType.DATA, Flags.FIN))]).toEqual([
      0, 0, 3, 0, 1, 1, 2, 3, 4, 9, 8, 7,
    ]);
    const big = encodeFrame(frame(5, new Uint8Array(0x010203)));
    expect([...big.subarray(0, 3)]).toEqual([1, 2, 3]);
  });

  test("ignores the reserved high bit of the stream id", () => {
    const bytes = encodeFrame(frame(5, [1]));
    bytes[5] = bytes[5]! | 0x80;
    const [decoded] = new FrameDecoder().push(bytes);
    expect(decoded?.streamId).toBe(5);
  });

  test("decodes several frames coalesced into one chunk", () => {
    const frames = [
      frame(1, [1, 2]),
      frame(3, []),
      frame(0, [0, 0, 0, 9], FrameType.WINDOW_UPDATE),
    ];
    const joined = Buffer.concat(frames.map((f) => encodeFrame(f)));
    expect(plain(new FrameDecoder().push(joined))).toEqual(plain(frames));
  });

  test("decodes a frame fed one byte at a time, header split included", () => {
    const decoder = new FrameDecoder();
    const bytes = encodeFrame(frame(7, [10, 20, 30, 40, 50], FrameType.DATA, Flags.FIN));
    const out: Frame[] = [];
    for (const byte of bytes) out.push(...decoder.push(new Uint8Array([byte])));
    expect(plain(out)).toEqual(plain([frame(7, [10, 20, 30, 40, 50], FrameType.DATA, Flags.FIN)]));
  });

  test("a zero-length frame completes as soon as its header does", () => {
    const decoder = new FrameDecoder();
    const bytes = encodeFrame(frame(9, [], FrameType.DATA, Flags.FIN));
    expect(decoder.push(bytes.subarray(0, 4))).toEqual([]);
    expect(decoder.push(bytes.subarray(4))).toHaveLength(1);
  });

  test("random splits and coalescing never change the decoded frames", () => {
    const rand = rng(42);
    for (let round = 0; round < 40; round++) {
      const frames = Array.from({ length: 1 + Math.floor(rand() * 30) }, () =>
        frame(
          1 + Math.floor(rand() * 1_000) * 2,
          randomBytes(rand, Math.floor(rand() * 300)),
          FrameType.DATA,
          rand() < 0.2 ? Flags.FIN : 0,
        ),
      );
      const bytes = Buffer.concat(frames.map((f) => encodeFrame(f)));
      const decoder = new FrameDecoder();
      const out: Frame[] = [];
      let offset = 0;
      while (offset < bytes.length) {
        const size = rand() < 0.3 ? 1 : 1 + Math.floor(rand() * 500);
        out.push(...decoder.push(new Uint8Array(bytes.subarray(offset, offset + size))));
        offset += size;
      }
      expect(plain(out)).toEqual(plain(frames));
    }
  });

  test("decoded payloads stay intact after later pushes reuse the caller's buffer", () => {
    const decoder = new FrameDecoder();
    const shared = new Uint8Array(encodeFrame(frame(1, [1, 2, 3])));
    const [first] = decoder.push(shared);
    shared.set(encodeFrame(frame(1, [7, 7, 7])));
    decoder.push(shared);
    expect([...first!.payload]).toEqual([1, 2, 3]);
  });
});

describe("denial of service", () => {
  test("an oversized length is rejected from the header alone", () => {
    const decoder = new FrameDecoder({ maxFrameSize: 1_024 });
    const header = encodeFrame(frame(1, [])).slice();
    header[0] = 0xff;
    header[1] = 0xff;
    header[2] = 0xff;
    expect(codeOf(() => decoder.push(header))).toBe("FRAME_TOO_LARGE");
    expect(codeOf(() => decoder.push(new Uint8Array([1])))).toBe("FRAME_TOO_LARGE");
  });

  test("the size limit is inclusive", () => {
    const decoder = new FrameDecoder({ maxFrameSize: 100 });
    expect(decoder.push(encodeFrame(frame(1, new Uint8Array(100))))).toHaveLength(1);
    expect(codeOf(() => decoder.push(encodeFrame(frame(1, new Uint8Array(101)))))).toBe(
      "FRAME_TOO_LARGE",
    );
  });

  test("control frames must carry their fixed payload size", () => {
    expect(
      codeOf(() =>
        new FrameDecoder().push(encodeFrame(frame(0, [0, 0, 1], FrameType.WINDOW_UPDATE))),
      ),
    ).toBe("FRAME_SIZE");
    expect(
      codeOf(() => new FrameDecoder().push(encodeFrame(frame(0, [1, 2, 3, 4], FrameType.PING)))),
    ).toBe("FRAME_SIZE");
  });

  test("byte-at-a-time input of 1 MiB decodes in linear time", () => {
    const decoder = new FrameDecoder({ maxFrameSize: 16_384 });
    const bytes = Buffer.concat(
      Array.from({ length: 64 }, (_, i) => encodeFrame(frame(1, new Uint8Array(16_384).fill(i)))),
    );
    const started = performance.now();
    let count = 0;
    const one = new Uint8Array(1);
    for (let i = 0; i < bytes.length; i++) {
      one[0] = bytes[i]!;
      count += decoder.push(one).length;
    }
    expect(count).toBe(64);
    expect(performance.now() - started).toBeLessThan(3_000);
  });
});

describe("flow windows", () => {
  test("consuming beyond the window and overflowing it are flow-control errors", () => {
    const window = new FlowWindow(10);
    window.consume(10);
    expect(codeOf(() => window.consume(1))).toBe("FLOW_CONTROL");
    window.increase(MAX_WINDOW);
    expect(codeOf(() => window.increase(1))).toBe("FLOW_CONTROL");
    expect(codeOf(() => new FlowWindow(5).increase(0))).toBe("PROTOCOL");
  });
});
