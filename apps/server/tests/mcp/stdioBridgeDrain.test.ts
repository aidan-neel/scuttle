import { describe, expect, test } from "bun:test";
import { runStdioBridge } from "../../src/mcp/stdioBridge.ts";

const linesOf = async function* (chunks: ReadonlyArray<string>) {
  for (const chunk of chunks) yield chunk;
};

const idOf = (json: string): number => {
  const message: unknown = JSON.parse(json);
  if (typeof message !== "object" || message === null || !("id" in message)) return -1;

  return typeof message.id === "number" ? message.id : -1;
};

const request = (id: number) => `${JSON.stringify({ jsonrpc: "2.0", id, method: "tools/list" })}\n`;

const initializeRequest = (id: number) =>
  `${JSON.stringify({ jsonrpc: "2.0", id, method: "initialize" })}\n`;

describe("runStdioBridge", () => {
  test("exits after stdin ends even when the server never answers", async () => {
    const methods: string[] = [];
    const started = performance.now();

    await runStdioBridge({
      endpoint: "http://127.0.0.1:1/mcp",
      input: linesOf([request(1)]),
      output: { write: () => true },
      drainTimeoutMs: 50,
      fetchImpl: (_url, init) => {
        methods.push(init?.method ?? "GET");
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        });
      },
    });

    expect(performance.now() - started).toBeLessThan(3_000);
    expect(methods).toEqual(["POST", "DELETE"]);
  });

  test("answers every request in a large chunk that splits lines across reads", async () => {
    const written: string[] = [];
    const ids = Array.from({ length: 2_000 }, (_, index) => index + 1);
    const payload = ids.map(request).join("");
    const chunks = [payload.slice(0, 12_345), payload.slice(12_345, 70_001), payload.slice(70_001)];

    await runStdioBridge({
      endpoint: "http://127.0.0.1:1/mcp",
      input: linesOf(chunks),
      output: { write: (line: string) => written.push(line) },
      fetchImpl: async (_url, init) => {
        if (init?.method === "DELETE") return new Response(null, { status: 204 });
        return Response.json({ jsonrpc: "2.0", id: idOf(String(init?.body)), result: {} });
      },
    });

    const answered = written.map(idOf).sort((a, b) => a - b);
    expect(answered).toEqual(ids);
  });
});

describe("runStdioBridge response forwarding", () => {
  const initializeResponse = () =>
    new Response(
      '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-03-26","serverInfo":{"name":"scuttle","version":"1.0.0"},"capabilities":{"tools":{}}}}',
      { headers: { "content-type": "application/json" } },
    );

  test("forwards a known-protocol single JSON object without reparsing it", async () => {
    const written: string[] = [];
    const requests: Array<{ method: string; protocolVersion: string | null }> = [];
    const spaced = '{"jsonrpc":"2.0", "id":2, "result":{"tools":[]}}';

    await runStdioBridge({
      endpoint: "http://127.0.0.1:1/mcp",
      input: linesOf([initializeRequest(1), request(2)]),
      output: { write: (line: string) => written.push(line) },
      fetchImpl: async (_url, init) => {
        if (init?.method === "DELETE") return new Response(null, { status: 204 });
        const headers = new Headers(init?.headers);
        requests.push({
          method: String(init?.method),
          protocolVersion: headers.get("mcp-protocol-version"),
        });
        const body: unknown = JSON.parse(String(init?.body));
        const isInitialize =
          typeof body === "object" &&
          body !== null &&
          "method" in body &&
          body.method === "initialize";
        if (isInitialize) return initializeResponse();
        return new Response(spaced, { headers: { "content-type": "application/json" } });
      },
    });

    expect(written).toHaveLength(2);
    expect(written[1]).toBe(`${spaced}\n`);
    expect(requests[1]).toEqual({ method: "POST", protocolVersion: "2025-03-26" });
  });

  test("still parses SSE frames once the protocol version is known", async () => {
    const written: string[] = [];
    const sse = `event: message\ndata: ${JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      result: { tools: [] },
    })}\n\n`;

    await runStdioBridge({
      endpoint: "http://127.0.0.1:1/mcp",
      input: linesOf([request(1), request(2)]),
      output: { write: (line: string) => written.push(line) },
      fetchImpl: async (_url, init) => {
        if (init?.method === "DELETE") return new Response(null, { status: 204 });
        const body: unknown = JSON.parse(String(init?.body));
        const isInitialize =
          typeof body === "object" &&
          body !== null &&
          "method" in body &&
          body.method === "initialize";
        if (isInitialize) return initializeResponse();
        return new Response(sse, { headers: { "content-type": "text/event-stream" } });
      },
    });

    expect(written).toHaveLength(2);
    expect(written[1]).toBe('{"jsonrpc":"2.0","id":2,"result":{"tools":[]}}\n');
  });

  test("passes a malformed body through once the protocol version is known", async () => {
    const written: string[] = [];
    const posted: string[] = [];
    const parseError = Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
      { status: 400 },
    );
    const initializeWithSession = () =>
      new Response(
        '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-03-26","serverInfo":{"name":"scuttle","version":"1.0.0"},"capabilities":{"tools":{}}}}',
        {
          headers: {
            "content-type": "application/json",
            "mcp-session-id": "session-1",
          },
        },
      );
    const input = async function* () {
      yield initializeRequest(1);
      await Bun.sleep(20);
      yield "not json\n";
    };

    await runStdioBridge({
      endpoint: "http://127.0.0.1:1/mcp",
      input: input(),
      output: { write: (line: string) => written.push(line) },
      drainTimeoutMs: 100,
      fetchImpl: async (_url, init) => {
        if (init?.method === "DELETE") return new Response(null, { status: 204 });
        const body = String(init?.body);
        posted.push(body);
        return body.includes('"initialize"') ? initializeWithSession() : parseError;
      },
    });

    expect(posted).toEqual([initializeRequest(1).trim(), "not json"]);
    expect(written.at(-1)).toContain('"code":-32700');
  });
});
