import { describe, expect, it } from "bun:test";
import { readLines } from "../../src/providers/stdioJsonRpc.ts";

const readerOf = (chunks: ReadonlyArray<string | Uint8Array>) => {
  const encoder = new TextEncoder();
  const queue = chunks.map((chunk) => (typeof chunk === "string" ? encoder.encode(chunk) : chunk));
  return {
    read: async () => {
      const value = queue.shift();
      return value === undefined ? { done: true as const } : { done: false as const, value };
    },
  };
};

describe("readLines", () => {
  it("emits every complete line and returns the unterminated remainder", async () => {
    const lines: string[] = [];
    const trailing = await readLines(readerOf(["one\ntw", "o\r\n\nthree\nfour"]), (line) =>
      lines.push(line),
    );

    expect(lines).toEqual(["one", "two", "three"]);
    expect(trailing).toBe("four");
  });

  it("keeps a multi-byte character split across reads intact", async () => {
    const bytes = new TextEncoder().encode("héllo wörld\nnext\n");
    const lines: string[] = [];
    const trailing = await readLines(
      readerOf([bytes.slice(0, 2), bytes.slice(2, 5), bytes.slice(5)]),
      (line) => lines.push(line),
    );

    expect(lines).toEqual(["héllo wörld", "next"]);
    expect(trailing).toBe("");
  });

  it("handles a large single chunk without dropping or reordering lines", async () => {
    const count = 5_000;
    const lines: string[] = [];
    const payload = Array.from({ length: count }, (_, index) => `line-${index}`).join("\n");
    const trailing = await readLines(readerOf([`${payload}\n`]), (line) => lines.push(line));

    expect(lines).toHaveLength(count);
    expect(lines[0]).toBe("line-0");
    expect(lines[count - 1]).toBe(`line-${count - 1}`);
    expect(trailing).toBe("");
  });

  it("returns an empty string when the stream ends right after a newline", async () => {
    const lines: string[] = [];
    const trailing = await readLines(readerOf(["done\n"]), (line) => lines.push(line));
    expect(lines).toEqual(["done"]);
    expect(trailing).toBe("");
  });
});
