import { describe, expect, test } from "bun:test";
import { lexMarkdown } from "../../../src/components/thread/markdownLex.ts";
import {
  closePendingCodeSpan,
  createFenceScan,
} from "../../../src/components/thread/markdownPendingCode.ts";
import { settledStreamingText } from "../../../src/components/thread/markdownStream.ts";

describe("closePendingCodeSpan", () => {
  test("closes an unclosed single-backtick span so the pill grows with the word", () => {
    expect(closePendingCodeSpan("Run `sleep")).toBe("Run `sleep`");
    expect(closePendingCodeSpan("Run `sleep 5")).toBe("Run `sleep 5`");
  });

  test("hides an opener that has no text after it yet", () => {
    expect(closePendingCodeSpan("Run `")).toBe("Run ");
    expect(closePendingCodeSpan("Run `  ")).toBe("Run ");
  });

  test("closes a double-backtick span with a double-backtick run", () => {
    expect(closePendingCodeSpan("Use ``a`b")).toBe("Use ``a`b``");
  });

  test("leaves a closed span, a closed span then plain text, and plain text alone", () => {
    for (const text of ["Run `sleep` now", "Run `sleep`", "Run ``a`b`` now", "No code here"]) {
      expect(closePendingCodeSpan(text)).toBe(text);
    }
  });

  test("leaves an escaped backtick alone", () => {
    expect(closePendingCodeSpan("Literal \\`tick")).toBe("Literal \\`tick");
  });

  test("leaves backticks inside an open or closed fenced block alone", () => {
    const open = "Intro\n\n```ts\nconst a = `x";
    const closed = "```ts\nconst a = `x\n```\nafter";

    expect(closePendingCodeSpan(open)).toBe(open);
    expect(closePendingCodeSpan(closed)).toBe(closed);
  });

  test("closes a span in the prose right after a closed fence", () => {
    expect(closePendingCodeSpan("```ts\nconst a = `x\n```\nThen run `sleep")).toBe(
      "```ts\nconst a = `x\n```\nThen run `sleep`",
    );
  });

  test("looks only at the last paragraph", () => {
    expect(closePendingCodeSpan("Stray ` tick\n\nThen `code")).toBe("Stray ` tick\n\nThen `code`");
    expect(closePendingCodeSpan("Stray ` tick\n\nPlain next")).toBe("Stray ` tick\n\nPlain next");
  });

  test("pairs a closing backtick with a span opened on an earlier line of the paragraph", () => {
    expect(closePendingCodeSpan("Run `a\nb`")).toBe("Run `a\nb`");
  });

  test("makes the lexer emit a code span while the closing backtick is still missing", () => {
    const [paragraph] = lexMarkdown(settledStreamingText("Run `sleep"));

    expect(paragraph?.type).toBe("paragraph");
    expect(paragraph && "tokens" in paragraph ? paragraph.tokens?.map((t) => t.type) : []).toEqual([
      "text",
      "codespan",
    ]);
  });

  test("shows exactly one code span at every prefix of a span being typed, and no raw backtick", () => {
    const full = "Run `sleep` then wait";
    const opener = full.indexOf("`");

    for (let end = opener + 2; end <= full.length; end += 1) {
      const tokens = lexMarkdown(settledStreamingText(full.slice(0, end)));
      const inline = tokens.flatMap((token) => ("tokens" in token ? (token.tokens ?? []) : []));
      const spans = inline.filter((token) => token.type === "codespan");
      const plain = inline.filter((token) => token.type === "text").map((token) => token.raw);

      expect(spans.length).toBe(1);
      expect(plain.join("").includes("`")).toBe(false);
    }
  });
});

describe("closePendingCodeSpan across a stream", () => {
  const REPLY = [
    "Intro with `code` and a `pending",
    "",
    "```ts",
    "const a = `x`;",
    "~~~ not a close",
    "```",
    "",
    "Then `more",
    "",
    "~~~~",
    "inside `tick",
    "~~~~",
    "",
    "Last `bit` and `open",
  ].join("\n");

  test("a scan resumed every tick matches a fresh scan at every prefix", () => {
    const scan = createFenceScan();
    for (let end = 0; end <= REPLY.length; end += 1) {
      const prefix = REPLY.slice(0, end);
      expect(closePendingCodeSpan(prefix, scan)).toBe(closePendingCodeSpan(prefix));
    }
  });

  test("a scan rescans when the text stops extending what it saw", () => {
    const scan = createFenceScan();
    const fenced = "```ts\nopen\n\nstill `in";
    expect(closePendingCodeSpan(fenced, scan)).toBe(fenced);

    expect(closePendingCodeSpan("Plain\nopen\n\nnow `out", scan)).toBe("Plain\nopen\n\nnow `out`");
  });

  test("a resumed scan reads only the lines after the ones it saw", () => {
    const scan = createFenceScan();
    const head = `${"line\n".repeat(2_000)}\nRun \`a`;
    closePendingCodeSpan(head, scan);

    expect(scan.scanned.length).toBe(head.lastIndexOf("\n") + 1);
    expect(closePendingCodeSpan(`${head}b`, scan)).toBe(`${head}b\``);
    expect(scan.scanned.length).toBe(head.lastIndexOf("\n") + 1);
  });
});
