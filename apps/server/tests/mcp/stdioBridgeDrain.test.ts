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
