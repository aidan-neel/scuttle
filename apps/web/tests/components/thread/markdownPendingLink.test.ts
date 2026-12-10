import { describe, expect, test } from "bun:test";
import {
  trimPendingLink,
  trimSettledPendingLink,
} from "../../../src/components/thread/markdownPendingLink.ts";
import { lexMarkdown } from "../../../src/components/thread/markdownLex.ts";
import { settledStreamingText } from "../../../src/components/thread/markdownStream.ts";

const THREAD_LINK = "[SCUT-4](scuttle-thread://3f9c1d2e)";

describe("trimPendingLink", () => {
  test("cuts a link whose destination has not closed", () => {
    expect(trimPendingLink("I'm going to steer [SCUT-4](scuttle-thread://3f9")).toBe(
      "I'm going to steer ",
    );
    expect(trimPendingLink("See [the PR](https://github.com/o/r/pull/1")).toBe("See ");
  });

  test("cuts a link whose text has not closed", () => {
    expect(trimPendingLink("I'm going to steer [SCUT")).toBe("I'm going to steer ");
    expect(trimPendingLink("Started [")).toBe("Started ");
  });

  test("cuts a closed label that may still get its destination", () => {
    expect(trimPendingLink("Started [SCUT-4]")).toBe("Started ");
  });

  test("cuts an unfinished image", () => {
    expect(trimPendingLink("Here: ![shot](/api/attachments/ab")).toBe("Here: ");
  });

  test("leaves finished links and the text after them alone", () => {
    for (const text of [
      `Started ${THREAD_LINK}`,
      `Started ${THREAD_LINK} on design.`,
      "A [link](https://example.com/a_(b)) with parens",
      "![shot](/a.png)",
    ]) {
      expect(trimPendingLink(text)).toBe(text);
    }
  });

  test("keeps earlier paragraphs and cuts only the open link in the last one", () => {
    expect(trimPendingLink(`Done ${THREAD_LINK}.\n\nNext [SCUT-5](scuttle-thr`)).toBe(
      `Done ${THREAD_LINK}.\n\nNext `,
    );
  });

  test("releases brackets that are clearly not links", () => {
    for (const text of [
      "- [ ]",
      "- [x]",
      "- [x] done",
      "arr[0] is first",
      "[note] then more",
      "a [b] (c",
      "Index [0](\nnot a link",
    ]) {
      expect(trimPendingLink(text)).toBe(text);
    }
  });

  test("releases an unclosed bracket followed by a long run of text", () => {
    const text = `Literal [ then ${"word ".repeat(60)}`;
    expect(trimPendingLink(text)).toBe(text);
  });

  test("leaves brackets inside inline and fenced code alone", () => {
    for (const text of [
      "Run `arr[0` now",
      "Run `[x](y`",
      "```ts\nconst a = [b](c",
      "Intro\n\n```md\n[SCUT-4](scuttle",
    ]) {
      expect(trimPendingLink(text)).toBe(text);
    }
  });

  test("cuts a half-written link on the line right after a closed fence", () => {
    expect(trimPendingLink("```ts\nconst a = 1;\n```\nSee [the PR](https://example.com/p")).toBe(
      "```ts\nconst a = 1;\n```\nSee ",
    );
    expect(trimPendingLink("~~~\ncode\n~~~\nSee [SCUT")).toBe("~~~\ncode\n~~~\nSee ");
  });

  test("keeps a finished link after a closed fence and brackets inside the fence", () => {
    for (const text of [
      `\`\`\`\ncode\n\`\`\`\nSee ${THREAD_LINK}`,
      "```md\n[x](http\n```",
      "```md\n[x](http\n```\nDone.",
    ]) {
      expect(trimPendingLink(text)).toBe(text);
    }
  });

  test("leaves everything alone while a fence is still open", () => {
    const text = "Intro\n```md\n[SCUT-4](scuttle-thr";
    expect(trimPendingLink(text)).toBe(text);
  });

  test("leaves an escaped bracket alone", () => {
    expect(trimPendingLink("Literal \\[SCUT")).toBe("Literal \\[SCUT");
  });
});

describe("settledStreamingText with a pending link", () => {
  test("holds the link back until its closing paren arrives", () => {
    const partial = "Dispatched [SCUT-4](scuttle-thread://3f9c";
    expect(settledStreamingText(partial)).toBe("Dispatched ");
    expect(settledStreamingText(`Dispatched ${THREAD_LINK}`)).toBe(`Dispatched ${THREAD_LINK}`);
  });

  test("never lets the lexer link a half-written URL after a fence", () => {
    const settled = settledStreamingText("```ts\nconst a = 1;\n```\nSee [the PR](https://exa");
    const tokens = lexMarkdown(settled);
    const json = JSON.stringify(tokens);

    expect(json).not.toContain('"type":"link"');
    expect(settled.endsWith("See ")).toBe(true);
  });

  test("still closes a pending code span before an unfinished link", () => {
    expect(settledStreamingText("Run `bun te")).toBe("Run `bun te`");
    expect(settledStreamingText("Run `bun` then [SCUT")).toBe("Run `bun` then ");
  });
});

describe("trimSettledPendingLink", () => {
  test("keeps ordinary bracketed text on a stopped reply", () => {
    for (const text of [
      "Range is [0, 5) for the loop.",
      "See the note [1]",
      "Started [SCUT",
      "Started [SCUT-4]",
      "Items: [a, b, c",
      "arr[0] is first",
      "- [ ]",
    ]) {
      expect(trimSettledPendingLink(text)).toBe(text);
    }
  });

  test("drops a destination that never closed", () => {
    expect(trimSettledPendingLink("I'm going to steer [SCUT-4](scuttle-thread://3f9")).toBe(
      "I'm going to steer ",
    );
    expect(trimSettledPendingLink("See [the PR](")).toBe("See ");
    expect(trimSettledPendingLink("Here: ![shot](/api/attachments/ab")).toBe("Here: ");
  });

  test("keeps finished links, code, and an earlier bracket before the cut", () => {
    for (const text of [
      `Done ${THREAD_LINK}`,
      "Run `[x](y`",
      "```md\n[x](http",
      "Literal \\[a](b",
    ]) {
      expect(trimSettledPendingLink(text)).toBe(text);
    }
    expect(trimSettledPendingLink("Note [1] and [SCUT-4](scuttle-thr")).toBe("Note [1] and ");
  });

  test("drops a destination that never closed after a closed fence", () => {
    expect(trimSettledPendingLink("```\ncode\n```\nSee [x](https://exa")).toBe(
      "```\ncode\n```\nSee ",
    );
  });
});

describe("trimPendingLink while streaming brackets", () => {
  test("holds a closed label that may still get its destination, then releases it", () => {
    expect(trimPendingLink("See the note [1]")).toBe("See the note ");
    expect(trimPendingLink("See the note [1] and")).toBe("See the note [1] and");
  });

  test("releases a label once its closing bracket is followed by something else", () => {
    expect(trimPendingLink("Range is [0] for the loop")).toBe("Range is [0] for the loop");
  });
});
