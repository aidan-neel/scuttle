import { FrameDecoder, type Frame, Session, type MuxStream } from "../src/index.ts";

export const rng = (seed: number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
};

export const randomBytes = (rand: () => number, length: number) => {
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) out[i] = Math.floor(rand() * 256);
  return out;
};

/** Re-chunks everything one side sends at random boundaries and delivers it asynchronously. */
const pipe = (rand: () => number, maxChunk: number, target: () => Session) => {
  const queue: Uint8Array[] = [];
  let scheduled = false;
  const pump = () => {
    scheduled = false;
    const total = queue.reduce((n, c) => n + c.length, 0);
    const all = new Uint8Array(total);
    let at = 0;
    for (const chunk of queue.splice(0)) {
      all.set(chunk, at);
      at += chunk.length;
    }
    let offset = 0;
    while (offset < all.length) {
      const size = 1 + Math.floor(rand() * maxChunk);
      target().receive(all.subarray(offset, offset + size));
      offset += size;
    }
  };
  return (bytes: Uint8Array) => {
    queue.push(bytes.slice());
    if (!scheduled) {
      scheduled = true;
      setTimeout(pump, 0);
    }
  };
};

export interface Pair {
  readonly client: Session;
  readonly server: Session;
  readonly incoming: MuxStream[];
  readonly wire: { readonly toServer: Frame[]; readonly toClient: Frame[] };
}

export const connect = (
  options: { seed?: number; maxChunk?: number; window?: number; maxFrameSize?: number } = {},
): Pair => {
  const rand = rng(options.seed ?? 1);
  const maxChunk = options.maxChunk ?? 7_000;
  const incoming: MuxStream[] = [];
  const toServer: Frame[] = [];
  const toClient: Frame[] = [];
  const watchServer = new FrameDecoder({ maxFrameSize: 2 ** 24 - 1 });
  const watchClient = new FrameDecoder({ maxFrameSize: 2 ** 24 - 1 });
  let client: Session | null = null;
  let server: Session | null = null;
  const sendToServer = pipe(rand, maxChunk, () => server!);
  const sendToClient = pipe(rand, maxChunk, () => client!);
  const common = {
    ...(options.window === undefined ? {} : { initialWindow: options.window }),
    ...(options.maxFrameSize === undefined ? {} : { maxFrameSize: options.maxFrameSize }),
  };
  client = new Session({
    role: "client",
    ...common,
    send: (bytes) => {
      toServer.push(...watchServer.push(bytes));
      sendToServer(bytes);
    },
  });
  server = new Session({
    role: "server",
    ...common,
    onStream: (stream) => incoming.push(stream),
    send: (bytes) => {
      toClient.push(...watchClient.push(bytes));
      sendToClient(bytes);
    },
  });
  return { client, server, incoming, wire: { toServer, toClient } };
};

/** A session whose peer is the test itself: frames it sends are decoded into `sent`. */
export const rawPeer = (
  role: "client" | "server",
  options: { window?: number; maxFrameSize?: number } = {},
) => {
  const sent: Frame[] = [];
  const decoder = new FrameDecoder({ maxFrameSize: 2 ** 24 - 1 });
  const incoming: MuxStream[] = [];
  const session = new Session({
    role,
    ...(options.window === undefined ? {} : { initialWindow: options.window }),
    ...(options.maxFrameSize === undefined ? {} : { maxFrameSize: options.maxFrameSize }),
    onStream: (stream) => incoming.push(stream),
    send: (bytes) => sent.push(...decoder.push(bytes)),
  });
  return { session, sent, incoming };
};

export const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

export const settle = async (rounds = 20) => {
  for (let i = 0; i < rounds; i++) await tick();
};

export const within = <T>(promise: Promise<T>, ms: number, label: string): Promise<T> =>
  Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms),
    ),
  ]);

export const equalBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && Buffer.from(a).equals(Buffer.from(b));
