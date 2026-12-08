import { describe, expect, mock, test } from "bun:test";
import { createHighlightClient } from "@/components/thread/codeHighlightClient.ts";
import type {
  HighlightedLines,
  HighlightRequest,
  HighlightTransport,
} from "@/components/thread/codeHighlightProtocol.ts";

interface Call {
  readonly request: HighlightRequest;
  readonly resolve: (lines: HighlightedLines | null) => void;
  readonly reject: (error: Error) => void;
}

const manualTransport = () => {
  const calls: Call[] = [];
  const transport: HighlightTransport = {
    highlight: (request) =>
      new Promise((resolve, reject) => calls.push({ request, resolve, reject })),
  };
  return { calls, transport };
};

const req = (code: string): HighlightRequest => ({ code, lang: "typescript", mode: "dark" });
const linesFor = (code: string): HighlightedLines => [[{ content: code, color: "#fff" }]];
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const setup = (maxInFlight = 2) => {
  const { calls, transport } = manualTransport();
  const createTransport = mock(() => transport);
  const client = createHighlightClient({ createTransport, capacity: 4, maxInFlight });
  return { calls, client, createTransport };
};

describe("createHighlightClient", () => {
  test("creates no transport until the first request", () => {
    const { client, createTransport } = setup();
    expect(client.peek(req("a"))).toBeUndefined();
    expect(createTransport).not.toHaveBeenCalled();

    client.request(req("a"), () => {});
    expect(createTransport).toHaveBeenCalledTimes(1);
  });

  test("shares one transport job between blocks that show the same code", async () => {
    const { calls, client } = setup();
    const first = mock((_lines: HighlightedLines) => {});
    const second = mock((_lines: HighlightedLines) => {});
    client.request(req("a"), first);
    client.request(req("a"), second);

    expect(calls).toHaveLength(1);
    calls[0]?.resolve(linesFor("a"));
    await settle();
    expect(first).toHaveBeenCalledWith(linesFor("a"));
    expect(second).toHaveBeenCalledWith(linesFor("a"));
  });

  test("serves a repeat request from the cache synchronously with no transport job", async () => {
    const { calls, client } = setup();
    client.request(req("a"), () => {});
    calls[0]?.resolve(linesFor("a"));
    await settle();

    const again = mock((_lines: HighlightedLines) => {});
    client.request(req("a"), again);
    expect(again).toHaveBeenCalledWith(linesFor("a"));
    expect(client.peek(req("a"))).toEqual(linesFor("a"));
    expect(calls).toHaveLength(1);
  });

  test("keeps at most maxInFlight jobs with the transport and starts the next as one finishes", async () => {
    const { calls, client } = setup(2);
    for (const code of ["a", "b", "c"]) client.request(req(code), () => {});

    expect(calls.map((call) => call.request.code)).toEqual(["a", "b"]);
    calls[0]?.resolve(linesFor("a"));
    await settle();
    expect(calls.map((call) => call.request.code)).toEqual(["a", "b", "c"]);
  });

  test("drops a queued job whose only block cancelled before the transport saw it", async () => {
    const { calls, client } = setup(1);
    client.request(req("a"), () => {});
    const stale = mock((_lines: HighlightedLines) => {});
    const cancel = client.request(req("stale"), stale);
    client.request(req("c"), () => {});
    cancel();

    calls[0]?.resolve(linesFor("a"));
    await settle();
    expect(calls.map((call) => call.request.code)).toEqual(["a", "c"]);
    expect(stale).not.toHaveBeenCalled();
  });

  test("keeps a queued job that another block still waits on", async () => {
    const { calls, client } = setup(1);
    client.request(req("a"), () => {});
    const cancel = client.request(req("b"), () => {});
    const keeper = mock((_lines: HighlightedLines) => {});
    client.request(req("b"), keeper);
    cancel();

    calls[0]?.resolve(linesFor("a"));
    await settle();
    calls[1]?.resolve(linesFor("b"));
    await settle();
    expect(keeper).toHaveBeenCalledWith(linesFor("b"));
  });

  test("ignores the response for a cancelled running job but caches it for the next visit", async () => {
    const { calls, client } = setup();
    const stale = mock((_lines: HighlightedLines) => {});
    const cancel = client.request(req("a"), stale);
    cancel();

    calls[0]?.resolve(linesFor("a"));
    await settle();
    expect(stale).not.toHaveBeenCalled();
    expect(client.peek(req("a"))).toEqual(linesFor("a"));
  });

  test("caches nothing for a failed job and retries it on the next request", async () => {
    const { calls, client } = setup();
    client.request(req("a"), () => {});
    calls[0]?.reject(new Error("worker crashed"));
    await settle();
    expect(client.peek(req("a"))).toBeUndefined();

    client.request(req("a"), () => {});
    expect(calls).toHaveLength(2);
  });

  test("keys the cache by theme so a theme switch highlights again", async () => {
    const { calls, client } = setup();
    client.request(req("a"), () => {});
    calls[0]?.resolve(linesFor("a"));
    await settle();

    client.request({ ...req("a"), mode: "light" }, () => {});
    expect(calls).toHaveLength(2);
    expect(calls[1]?.request.mode).toBe("light");
  });

  test("evicts the oldest highlights once cached code passes maxCachedChars", async () => {
    const { calls, transport } = manualTransport();
    const client = createHighlightClient({
      createTransport: () => transport,
      capacity: 100,
      maxCachedChars: 2_500,
      maxInFlight: 10,
    });
    const blocks = ["a", "b", "c"].map((name) => name.repeat(1_000));
    for (const code of blocks) client.request(req(code), () => {});
    for (const call of calls) call.resolve(linesFor(call.request.code));
    await settle();

    expect(client.peek(req(blocks[0] ?? ""))).toBeUndefined();
    expect(client.peek(req(blocks[1] ?? ""))).toBeDefined();
    expect(client.peek(req(blocks[2] ?? ""))).toBeDefined();
  });

  test("frees the in-flight slot of a job the transport settled as null, so the queue moves on", async () => {
    const { calls, client } = setup(1);
    const timedOut = mock((_lines: HighlightedLines) => {});
    client.request(req("wedged"), timedOut);
    client.request(req("next"), () => {});

    calls[0]?.resolve(null);
    await settle();
    expect(timedOut).not.toHaveBeenCalled();
    expect(client.peek(req("wedged"))).toBeUndefined();
    expect(calls.map((call) => call.request.code)).toEqual(["wedged", "next"]);
  });
});
