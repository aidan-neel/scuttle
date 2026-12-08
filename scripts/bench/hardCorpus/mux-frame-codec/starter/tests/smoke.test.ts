import { expect, test } from "bun:test";
import { encodeFrame, FrameDecoder, FrameType, Session } from "../src/index.ts";

test("round-trips a frame through the decoder", () => {
  const frame = { type: FrameType.DATA, flags: 0, streamId: 1, payload: new Uint8Array([1, 2, 3]) };
  const [decoded] = new FrameDecoder().push(encodeFrame(frame));
  expect(decoded?.streamId).toBe(1);
  expect([...decoded!.payload]).toEqual([1, 2, 3]);
});

test("delivers a small message between two sessions", async () => {
  let server: Session | null = null;
  const received: Uint8Array[] = [];
  const client = new Session({ role: "client", send: (bytes) => server!.receive(bytes) });
  server = new Session({
    role: "server",
    send: (bytes) => client.receive(bytes),
    onStream: (stream) => {
      void stream.readAll().then((data) => received.push(data));
    },
  });
  const stream = client.openStream();
  await stream.write(new TextEncoder().encode("hello"));
  await stream.end();
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(new TextDecoder().decode(received[0])).toBe("hello");
});
