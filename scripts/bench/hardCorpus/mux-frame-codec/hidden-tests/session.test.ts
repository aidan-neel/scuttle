import { describe, expect, test } from "bun:test";
import { encodeFrame, Flags, FrameType, MuxError } from "../src/index.ts";
import { connect, equalBytes, randomBytes, rawPeer, rng, settle, tick, within } from "./harness.ts";

const text = (s: string) => new TextEncoder().encode(s);
const str = (b: Uint8Array) => new TextDecoder().decode(b);
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

const codeOf = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof MuxError) return error.code;
    throw error;
  }
  return "no error";
};

describe("streams and half-close", () => {
  test("each side can keep sending after the other half-closes", async () => {
    const { client, incoming } = connect();
    const stream = client.openStream();
    await stream.write(text("ping?"));
    await stream.end();
    await settle();
    const remote = incoming[0]!;
    expect(str(await within(remote.readAll(), 2_000, "server read"))).toBe("ping?");
    expect(remote.remoteEnded).toBe(true);
    expect(remote.isClosed).toBe(false);
    await remote.write(text("pong!"));
    await remote.end();
    expect(str(await within(stream.readAll(), 2_000, "client read"))).toBe("pong!");
  });

  test("fully closed streams are removed from both sessions", async () => {
    const { client, server, incoming } = connect();
    const stream = client.openStream();
    await stream.end();
    await settle();
    await incoming[0]!.end();
    await settle();
    expect(stream.isClosed).toBe(true);
    expect(incoming[0]!.isClosed).toBe(true);
    expect(client.activeStreams).toBe(0);
    expect(server.activeStreams).toBe(0);
  });

  test("writing after end rejects, and end is idempotent", async () => {
    const { client } = connect();
    const stream = client.openStream();
    const first = stream.end();
    expect(stream.end()).toBe(first);
    await first;
    expect(await codeOf(stream.write(text("late")))).toBe("STREAM_CLOSED");
  });

  test("an empty stream that is opened and ended still reaches the peer", async () => {
    const { client, incoming } = connect();
    await client.openStream().end();
    await settle();
    expect(incoming).toHaveLength(1);
    expect((await within(incoming[0]!.readAll(), 1_000, "read")).length).toBe(0);
  });

  test("clients open odd ids and servers open even ids, both increasing", async () => {
    const { client, server } = connect();
    expect([client.openStream().id, client.openStream().id, client.openStream().id]).toEqual([
      1, 3, 5,
    ]);
    expect([server.openStream().id, server.openStream().id]).toEqual([2, 4]);
  });

  test("streams opened in one order but written in another all arrive", async () => {
    const { client, incoming } = connect();
    const a = client.openStream();
    const b = client.openStream();
    await b.write(text("second"));
    await a.write(text("first"));
    await Promise.all([a.end(), b.end()]);
    await settle();
    const bodies = await Promise.all(incoming.map((s) => within(s.readAll(), 1_000, "read")));
    expect(bodies.map(str).toSorted()).toEqual(["first", "second"]);
  });
});

describe("flow control", () => {
  test("a write larger than every window completes and never overruns a window", async () => {
    const { client, server, incoming, wire } = connect({
      window: 65_535,
      maxFrameSize: 16_384,
      seed: 7,
    });
    const payload = randomBytes(rng(3), 1_000_000);
    const stream = client.openStream();
    const done = stream.write(payload).then(() => stream.end());
    await settle(5);
    const received = await within(incoming[0]!.readAll(), 10_000, "large read");
    await done;
    expect(equalBytes(received, payload)).toBe(true);
    expect(client.isClosed || server.isClosed).toBe(false);
    const data = wire.toServer.filter((f) => f.type === FrameType.DATA);
    expect(data.every((f) => f.payload.length <= 16_384)).toBe(true);
    expect(data.reduce((n, f) => n + f.payload.length, 0)).toBe(1_000_000);
  }, 20_000);

  test("a sender blocks at the stream window until the reader reads", async () => {
    const { client, incoming } = connect({ window: 65_535 });
    const stream = client.openStream();
    let finished = false;
    const write = stream.write(new Uint8Array(100_000)).then(() => {
      finished = true;
    });
    await settle();
    expect(finished).toBe(false);
    expect(stream.sendWindow).toBe(0);
    const firstRead = incoming[0]!.read();
    expect(firstRead.length).toBe(65_535);
    await settle();
    await within(write, 2_000, "write after read");
    expect(finished).toBe(true);
    expect(incoming[0]!.read().length).toBe(100_000 - 65_535);
  });

  test("reading hands exactly the bytes read back to the sender's stream window", async () => {
    const { client, incoming } = connect({ window: 10_000 });
    const stream = client.openStream();
    await stream.write(new Uint8Array(6_000));
    await settle();
    expect(stream.sendWindow).toBe(4_000);
    expect(incoming[0]!.read().length).toBe(6_000);
    await settle();
    expect(stream.sendWindow).toBe(10_000);
  });

  test("a stream nobody reads cannot starve other streams of the connection window", async () => {
    const { client, incoming } = connect({ window: 65_535 });
    const stuck = client.openStream();
    void stuck.write(new Uint8Array(500_000)).catch(() => undefined);
    await settle();
    const healthy = client.openStream();
    const body = randomBytes(rng(9), 200_000);
    void healthy.write(body).then(() => healthy.end());
    await settle();
    const other = incoming.find((s) => s.id === healthy.id)!;
    const received = await within(other.readAll(), 3_000, "healthy stream");
    expect(equalBytes(received, body)).toBe(true);
  });

  test("six streams under random chunking all deliver their exact bytes", async () => {
    for (const seed of [11, 12, 13]) {
      const rand = rng(seed);
      const { client, incoming } = connect({
        seed,
        window: 32_768,
        maxFrameSize: 4_096,
        maxChunk: 900,
      });
      const bodies = Array.from({ length: 6 }, () =>
        randomBytes(rand, Math.floor(rand() * 120_000)),
      );
      const streams = bodies.map(() => client.openStream());
      const writes = streams.map(async (stream, i) => {
        const body = bodies[i]!;
        let offset = 0;
        while (offset < body.length) {
          const size = 1 + Math.floor(rand() * 9_000);
          await stream.write(body.subarray(offset, offset + size));
          offset += size;
        }
        await stream.end();
      });
      await settle(5);
      const received = await within(
        Promise.all(incoming.map((s) => s.readAll())),
        10_000,
        `seed ${seed}`,
      );
      await Promise.all(writes);
      for (const [i, stream] of streams.entries()) {
        const got = received[incoming.findIndex((s) => s.id === stream.id)]!;
        expect(equalBytes(got, bodies[i]!)).toBe(true);
      }
    }
  }, 30_000);
});

describe("resets and protocol errors", () => {
  test("a reset rejects the peer's pending write and reader but spares other streams", async () => {
    const { client, incoming } = connect({ window: 1_000 });
    const doomed = client.openStream();
    const fine = client.openStream();
    const pending = codeOf(doomed.write(new Uint8Array(50_000)));
    await fine.write(text("ok"));
    await fine.end();
    await settle();
    const remoteDoomed = incoming.find((s) => s.id === doomed.id)!;
    remoteDoomed.reset();
    await settle();
    expect(await pending).toBe("STREAM_RESET");
    expect(await codeOf(doomed.readAll())).toBe("STREAM_RESET");
    const remoteFine = incoming.find((s) => s.id === fine.id)!;
    expect(str(await within(remoteFine.readAll(), 1_000, "fine"))).toBe("ok");
  });

  test("data after the peer's FIN resets only that stream", () => {
    const { session, sent } = rawPeer("server");
    session.receive(
      encodeFrame({ type: FrameType.DATA, flags: Flags.FIN, streamId: 1, payload: text("a") }),
    );
    session.receive(
      encodeFrame({ type: FrameType.DATA, flags: 0, streamId: 1, payload: text("b") }),
    );
    expect(sent.some((f) => f.type === FrameType.RST && f.streamId === 1)).toBe(true);
    expect(session.isClosed).toBe(false);
  });

  test("a peer that ignores the window gets GOAWAY with FLOW_CONTROL", () => {
    const { session, sent } = rawPeer("server", { window: 65_535 });
    for (let i = 0; i < 5; i++) {
      session.receive(
        encodeFrame({
          type: FrameType.DATA,
          flags: 0,
          streamId: 1,
          payload: new Uint8Array(14_000),
        }),
      );
    }
    expect(session.isClosed).toBe(true);
    expect(session.closeError?.code).toBe("FLOW_CONTROL");
    expect(sent.at(-1)?.type).toBe(FrameType.GOAWAY);
  });

  test("an oversized frame closes the session before its payload arrives", async () => {
    const { session, sent } = rawPeer("server", { maxFrameSize: 16_384 });
    const header = encodeFrame({
      type: FrameType.DATA,
      flags: 0,
      streamId: 1,
      payload: new Uint8Array(0),
    });
    header[0] = 0x10;
    session.receive(header);
    expect(session.closeError?.code).toBe("FRAME_TOO_LARGE");
    expect(sent.at(-1)?.type).toBe(FrameType.GOAWAY);
    expect(() => session.openStream()).toThrow();
  });

  test("window overflow, zero increments and DATA on stream 0 are connection errors", () => {
    const overflow = rawPeer("client");
    overflow.session.receive(
      encodeFrame({
        type: FrameType.WINDOW_UPDATE,
        flags: 0,
        streamId: 0,
        payload: new Uint8Array(u32(2 ** 31 - 1)),
      }),
    );
    expect(overflow.session.closeError?.code).toBe("FLOW_CONTROL");
    const zero = rawPeer("client");
    zero.session.openStream();
    zero.session.receive(
      encodeFrame({
        type: FrameType.WINDOW_UPDATE,
        flags: 0,
        streamId: 1,
        payload: new Uint8Array(u32(0)),
      }),
    );
    expect(zero.session.closeError?.code).toBe("PROTOCOL");
    const data0 = rawPeer("client");
    data0.session.receive(
      encodeFrame({ type: FrameType.DATA, flags: 0, streamId: 0, payload: text("x") }),
    );
    expect(data0.session.closeError?.code).toBe("PROTOCOL");
  });

  test("a peer may not open streams with the local side's id parity", () => {
    const { session } = rawPeer("server");
    session.receive(
      encodeFrame({ type: FrameType.DATA, flags: 0, streamId: 2, payload: text("x") }),
    );
    expect(session.closeError?.code).toBe("PROTOCOL");
  });

  test("closing the session rejects pending writes", async () => {
    const { session } = rawPeer("client", { window: 10 });
    const stream = session.openStream();
    const pending = stream.write(new Uint8Array(100));
    session.receive(
      encodeFrame({ type: FrameType.GOAWAY, flags: 0, streamId: 0, payload: new Uint8Array(8) }),
    );
    expect(session.isClosed).toBe(true);
    expect(await codeOf(pending)).toBe("SESSION_CLOSED");
  });

  test("pings are answered with ACK and the same payload", async () => {
    const { client } = connect();
    await within(client.ping(), 1_000, "ping");
    const { session, sent } = rawPeer("server");
    session.receive(
      encodeFrame({
        type: FrameType.PING,
        flags: 0,
        streamId: 0,
        payload: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]),
      }),
    );
    await tick();
    const ack = sent.find((f) => f.type === FrameType.PING);
    expect(ack?.flags).toBe(Flags.ACK);
    expect([...ack!.payload]).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
});
