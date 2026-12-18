import { describe, expect, test } from "bun:test";
import { createHighlightClient } from "../../src/components/thread/codeHighlightClient.ts";
import type { HighlightedLines } from "../../src/components/thread/codeHighlightProtocol.ts";
import { lexMarkdown } from "../../src/components/thread/markdownLex.ts";

const highlightRequest = (client: ReturnType<typeof createHighlightClient>, code: string) =>
  new Promise<HighlightedLines>((resolve) => {
    client.request({ code, lang: "typescript", mode: "dark" }, resolve);
  });

describe("bounded render caches", () => {
  test("highlight cache evicts least-recently-used entries past capacity", async () => {
    let calls = 0;
    const client = createHighlightClient({
      createTransport: () => ({
        highlight: async (request) => {
          calls += 1;
          return [[{ content: request.code }]];
        },
      }),
      capacity: 2,
      maxCachedChars: 1000,
    });

    await highlightRequest(client, "first");
    await highlightRequest(client, "second");
    const first = await highlightRequest(client, "first");
    expect(first).toEqual([[{ content: "first" }]]);
    expect(calls).toBe(2);

    await highlightRequest(client, "third");
    expect(client.peek({ code: "first", lang: "typescript", mode: "dark" })).toBeDefined();
    expect(client.peek({ code: "second", lang: "typescript", mode: "dark" })).toBeUndefined();
    expect(client.peek({ code: "third", lang: "typescript", mode: "dark" })).toBeDefined();
  });

  test("markdown lexing reuses tokens for repeated text and skips caching huge replies", () => {
    const first = lexMarkdown("hello **world**");
    expect(lexMarkdown("hello **world**")).toBe(first);
    expect(lexMarkdown("hello **world**", true)).not.toBe(first);

    const huge = "a".repeat(40_000);
    const firstHuge = lexMarkdown(huge);
    expect(lexMarkdown(huge)).not.toBe(firstHuge);
  });
});
