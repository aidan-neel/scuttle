/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import {
  keyResolver,
  type LinkifyOptions,
  linkifyText,
  projectKeyScope,
} from "../../../src/components/thread/entityLinks.ts";
import { openTailStart } from "../../../src/components/thread/markdownStream.ts";

const resolve = keyResolver(
  [{ key: "SCUT-1" }, { key: "SCUT-12" }, { key: "SCUT-13" }],
  [{ key: "SCUT-14", childThreadId: "t14" }],
);

const linked = (text: string, options?: LinkifyOptions) =>
  linkifyText(text, resolve, options)
    .filter((segment) => segment.kind === "entity")
    .map((segment) => segment.text);

describe("a bare key in prose", () => {
  test.each([
    "SCUT-12",
    "SCUT-12.",
    "SCUT-12...",
    "(SCUT-12)",
    "[SCUT-12]",
    '"SCUT-12"',
    "“SCUT-12”",
    "SCUT-12, then",
    "SCUT-12: done",
    "SCUT-12; done",
    "SCUT-12?",
    "SCUT-12!",
    "SCUT-12's plan",
    "SCUT-12’s plan",
    "wait—SCUT-12—then",
    "SCUT-12 - ok",
    "SCUT-12\nnext",
  ])("links in %p", (text) => {
    expect(linked(text)).toEqual(["SCUT-12"]);
  });

  test("keeps the surrounding text, so a copy reads the same", () => {
    const text = "Ask SCUT-12's owner (SCUT-14).";
    expect(
      linkifyText(text, resolve)
        .map((segment) => segment.text)
        .join(""),
    ).toBe(text);
  });

  test.each([
    "src/SCUT-12",
    "src/SCUT-12.ts",
    "SCUT-12/notes",
    "SCUT-12/SCUT-13",
    "C:\\repo\\SCUT-12",
    "SCUT-12\\notes",
    "scuttle/fix-SCUT-12",
    "fix-SCUT-12",
    "SCUT-12-fix-links",
    "feature_SCUT-12",
    "SCUT-12_v2",
    "SCUT-12.md",
    "SCUT-12.5",
    "v1.SCUT-12",
    "xSCUT-12",
    "éSCUT-12",
    "SCUT-12x",
    "SCUT-123",
    "?issue=SCUT-12",
    "page#SCUT-12",
    "$SCUT-12",
    "~SCUT-12",
    "SCUT-12@v2",
    "git@host:SCUT-12.git",
    "www.example.com/SCUT-12",
    "ssh://host/SCUT-12",
    "https://example.com/SCUT-12",
    "https://example.com/?a=1&key=SCUT-12",
  ])("stays text inside %p", (text) => {
    expect(linked(text)).toEqual([]);
  });

  test("stays text when unknown or from another prefix", () => {
    expect(linked("SCUT-99, UTF-8, and FOO-12")).toEqual([]);
  });

  test("links once a worker with that key exists", () => {
    const later = keyResolver([], [{ key: "SCUT-99", childThreadId: "t99" }]);
    expect(linkifyText("SCUT-99", later)).toEqual([
      { kind: "entity", ref: { kind: "thread", threadId: "t99" }, text: "SCUT-99" },
    ]);
  });
});

describe("a key in streaming text", () => {
  const open = { holdGrowingKeys: true };

  test.each(["on SCUT-1", "on SCUT-1.", "on SCUT-1-", "on SCUT-1:", "**SCUT-1", "SCUT-1*"])(
    "is held while %p may still grow",
    (text) => {
      expect(linked(text, open)).toEqual([]);
    },
  );

  test("links as soon as something ends it", () => {
    expect(linked("on SCUT-1 ", open)).toEqual(["SCUT-1"]);
    expect(linked("on SCUT-1, then SCUT-12", open)).toEqual(["SCUT-1"]);
  });

  test("is held inside code or a link that has not closed yet", () => {
    expect(linked("run `git switch SCUT-12 now", open)).toEqual([]);
    expect(linked("[see SCUT-12 for more", open)).toEqual([]);
  });

  test("never links a shorter key on the way to a longer one", () => {
    const text = "Waiting on SCUT-12 and SCUT-13, then SCUT-1.";
    const final = linked(text);
    for (let end = 1; end <= text.length; end += 1) {
      const shown = text.slice(0, end);
      const now = linked(shown, { holdGrowingKeys: !/\s$/.test(shown) });
      expect(now).toEqual(final.slice(0, now.length));
    }
  });
});

describe("openTailStart", () => {
  const start = (...raws: ReadonlyArray<string>) => openTailStart(raws.map((raw) => ({ raw })));

  test("is the last token when it contains whitespace", () => {
    expect(start("a ", "**b**", " c SCUT-1")).toBe(2);
  });

  test("reaches back over tokens the source can still join", () => {
    expect(start("on SCUT-1", "_", "x")).toBe(0);
    expect(start("done ", "see SCUT-1", "**x**")).toBe(1);
  });
});

describe("a key in a typed message", () => {
  const typed = { userPlainText: true };

  test("links in prose", () => {
    expect(linked("check SCUT-12 and SCUT-14", typed)).toEqual(["SCUT-12", "SCUT-14"]);
  });

  test("stays text in code and in link syntax", () => {
    const text = [
      "run `SCUT-12` then",
      "```",
      "SCUT-12",
      "```",
      "[SCUT-12](https://example.com)",
      "``` SCUT-13",
    ].join("\n");
    expect(linked(text, typed)).toEqual([]);
  });

  test("leaves typed URLs as written", () => {
    const text = "see https://github.com/o/r/pull/5 and scuttle-thread://t_9";
    expect(linkifyText(text, resolve, typed)).toEqual([{ kind: "text", text }]);
  });
});

describe("projectKeyScope", () => {
  const issues = [
    { key: "SCUT-1", agentId: "mine" },
    { key: "OTHR-1", agentId: "theirs" },
  ];
  const workers = [
    { key: "SCUT-2", childThreadId: "t-mine" },
    { key: "OTHR-2", childThreadId: "t-theirs" },
  ];
  const directory = {
    agents: [
      { id: "mine", projectId: "p1" },
      { id: "theirs", projectId: "p2" },
    ],
    threads: [
      { id: "t-mine", projectId: "p1" },
      { id: "t-theirs", projectId: "p2" },
    ],
  };
  const keys = ["SCUT-1", "SCUT-2", "OTHR-1", "OTHR-2"];

  test("resolves only issues and workers of the conversation's project", () => {
    const scoped = keyResolver(issues, workers, projectKeyScope("p1", directory));
    expect(keys.filter((key) => scoped(key) !== null)).toEqual(["SCUT-1", "SCUT-2"]);
  });

  test("resolves everything where no project applies", () => {
    const unscoped = keyResolver(issues, workers, projectKeyScope(null, directory));
    expect(keys.filter((key) => unscoped(key) !== null)).toEqual(keys);
  });
});
