/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import {
  classifyLinkTarget,
  hasCustomLabel,
  isGenericPrLabel,
  linkifyText,
  keyResolver,
  mayContainEntity,
  parsePrUrl,
  parseThreadTarget,
  threadHref,
  prNumberLabel,
} from "../../../src/components/thread/entityLinks.ts";

const known = (keys: ReadonlyArray<string>) =>
  keyResolver(
    keys.map((key) => ({ key })),
    [],
  );

describe("parsePrUrl", () => {
  test("parses GitHub pull request URLs, including trailing tabs", () => {
    expect(parsePrUrl("https://github.com/aidan-neel/scuttle/pull/223")).toEqual({
      kind: "pr",
      url: "https://github.com/aidan-neel/scuttle/pull/223",
      canonicalUrl: "https://github.com/aidan-neel/scuttle/pull/223",
      forge: "github",
      repo: "aidan-neel/scuttle",
      number: 223,
    });
    const files = parsePrUrl("https://github.com/o/r/pull/9/files#diff-1");
    expect(files?.number).toBe(9);
    expect(files?.canonicalUrl).toBe("https://github.com/o/r/pull/9");
  });

  test("parses GitLab merge requests with nested groups", () => {
    const mr = parsePrUrl("https://gitlab.example.com/group/sub/repo/-/merge_requests/42");
    expect(mr?.forge).toBe("gitlab");
    expect(mr?.repo).toBe("group/sub/repo");
    expect(mr?.number).toBe(42);
    expect(mr?.canonicalUrl).toBe("https://gitlab.example.com/group/sub/repo/-/merge_requests/42");
  });

  test("rejects non-PR URLs", () => {
    expect(parsePrUrl("https://github.com/o/r/issues/4")).toBeNull();
    expect(parsePrUrl("https://github.com/o/r")).toBeNull();
    expect(parsePrUrl("https://example.com/pull/3")).toBeNull();
  });
});

describe("parseThreadTarget", () => {
  test("accepts scuttle-thread scheme and in-app thread paths", () => {
    expect(parseThreadTarget("scuttle-thread://thr_abc-123")).toEqual({
      kind: "thread",
      threadId: "thr_abc-123",
    });
    expect(parseThreadTarget("/threads/abc123?x=1")?.threadId).toBe("abc123");
  });

  test("rejects empty or foreign targets", () => {
    expect(parseThreadTarget("scuttle-thread://")).toBeNull();
    expect(parseThreadTarget("https://example.com/threads/abc")).toBeNull();
  });
});

describe("classifyLinkTarget", () => {
  test("classifies thread, PR and issue links", () => {
    expect(classifyLinkTarget("scuttle-thread://t1")?.kind).toBe("thread");
    expect(classifyLinkTarget("https://github.com/o/r/pull/1")?.kind).toBe("pr");
    expect(classifyLinkTarget("/issues?issue=AID-30")).toEqual({ kind: "issue", key: "AID-30" });
    expect(classifyLinkTarget("/issues", "AID-41")).toEqual({ kind: "issue", key: "AID-41" });
  });

  test("classifies scuttle-issue links by id, taking the key from the label", () => {
    const ref = classifyLinkTarget("scuttle-issue://abc-123", "SCUT-3");
    expect(ref).toEqual({ kind: "issue", key: "SCUT-3", issueId: "abc-123" });
    expect(ref !== null && hasCustomLabel(ref, "SCUT-3", "scuttle-issue://abc-123")).toBe(false);
    const custom = classifyLinkTarget("scuttle-issue://abc-123", "the login bug");
    expect(custom).toEqual({ kind: "issue", key: null, issueId: "abc-123" });
    expect(classifyLinkTarget("scuttle-issue://bad id", "SCUT-3")).toBeNull();
  });

  test("returns null for plain links", () => {
    expect(classifyLinkTarget("https://example.com")).toBeNull();
    expect(classifyLinkTarget("/issues", "the board")).toBeNull();
  });
});

describe("PR labels", () => {
  const pr = parsePrUrl("https://github.com/o/r/pull/223");
  const mr = parsePrUrl("https://gitlab.com/g/r/-/merge_requests/7");

  test("prNumberLabel uses # for GitHub and ! for GitLab", () => {
    if (pr === null || mr === null) throw new Error("expected parsed refs");
    expect(prNumberLabel(pr)).toBe("#223");
    expect(prNumberLabel(mr)).toBe("!7");
  });

  test("generic labels collapse to compact numbers", () => {
    if (pr === null || mr === null) throw new Error("expected parsed refs");
    for (const label of ["", "#223", "PR #223", "pr 223", "o/r#223", pr.url, `${pr.url}/`]) {
      expect(isGenericPrLabel(pr, label)).toBe(true);
    }
    expect(isGenericPrLabel(mr, "MR !7")).toBe(true);
    expect(isGenericPrLabel(pr, "Shorter finding write-ups")).toBe(false);
    expect(isGenericPrLabel(pr, "#224")).toBe(false);
  });

  test("hasCustomLabel keeps meaningful titles only", () => {
    if (pr === null) throw new Error("expected parsed ref");
    expect(hasCustomLabel(pr, pr.url, pr.url)).toBe(false);
    expect(hasCustomLabel(pr, "PR #223", pr.url)).toBe(false);
    expect(hasCustomLabel(pr, "Prompt tweak", pr.url)).toBe(true);
    const thread = { kind: "thread", threadId: "t1" } as const;
    expect(hasCustomLabel(thread, "scuttle-thread://t1", "scuttle-thread://t1")).toBe(false);
    expect(hasCustomLabel(thread, "Worker 2", "scuttle-thread://t1")).toBe(true);
  });
});

describe("linkifyText", () => {
  test("returns plain text when nothing matches", () => {
    expect(mayContainEntity("Quiet right now.")).toBe(false);
    expect(linkifyText("Quiet right now.", known([]))).toEqual([
      { kind: "text", text: "Quiet right now." },
    ]);
  });

  test("links known issue keys only", () => {
    expect(linkifyText("The updater digest check (AID-30), and FOO-1.", known(["AID-30"]))).toEqual(
      [
        { kind: "text", text: "The updater digest check (" },
        { kind: "entity", ref: { kind: "issue", key: "AID-30" }, text: "AID-30" },
        { kind: "text", text: "), and FOO-1." },
      ],
    );
  });

  test("links a bare worker key to the worker's thread", () => {
    const resolve = keyResolver([], [{ key: "AID-31", childThreadId: "t_31" }]);
    expect(linkifyText("Done by AID-31.", resolve)).toEqual([
      { kind: "text", text: "Done by " },
      { kind: "entity", ref: { kind: "thread", threadId: "t_31" }, text: "AID-31" },
      { kind: "text", text: "." },
    ]);
  });

  test("prefers the issue when an issue and a worker share a key", () => {
    const resolve = keyResolver([{ key: "AID-30" }], [{ key: "AID-30", childThreadId: "t_30" }]);
    expect(resolve("AID-30")).toEqual({ kind: "issue", key: "AID-30" });
  });

  test("ignores issue-like tokens embedded in words", () => {
    expect(linkifyText("xAID-30 AID-30x", known(["AID-30"]))).toEqual([
      { kind: "text", text: "xAID-30 AID-30x" },
    ]);
  });

  test("links bare PR URLs and trims trailing punctuation", () => {
    const segments = linkifyText("See https://github.com/o/r/pull/5.", known([]));
    expect(segments).toHaveLength(3);
    expect(segments[0]).toEqual({ kind: "text", text: "See " });
    expect(segments[1]?.kind).toBe("entity");
    expect(segments[1]?.text).toBe("https://github.com/o/r/pull/5");
    expect(segments[2]).toEqual({ kind: "text", text: "." });
  });

  test("links bare thread URIs and leaves other URLs as text", () => {
    const segments = linkifyText(
      "Worker at scuttle-thread://t_9 and https://example.com/x",
      known([]),
    );
    expect(segments).toEqual([
      { kind: "text", text: "Worker at " },
      {
        kind: "entity",
        ref: { kind: "thread", threadId: "t_9" },
        text: "scuttle-thread://t_9",
      },
      { kind: "text", text: " and https://example.com/x" },
    ]);
  });

  test("links bare scuttle-issue URIs by id", () => {
    expect(linkifyText("Blocked by scuttle-issue://abc-123.", known([]))).toEqual([
      { kind: "text", text: "Blocked by " },
      {
        kind: "entity",
        ref: { kind: "issue", key: null, issueId: "abc-123" },
        text: "scuttle-issue://abc-123",
      },
      { kind: "text", text: "." },
    ]);
  });

  test("shows only the label of a link cut off before its closing parenthesis", () => {
    const resolve = keyResolver([], [{ key: "SIVI-16", childThreadId: "t_16" }]);
    expect(linkifyText("Finished [SIVI-16](scuttle-thread://t_1", resolve)).toEqual([
      { kind: "text", text: "Finished " },
      { kind: "entity", ref: { kind: "thread", threadId: "t_16" }, text: "SIVI-16" },
    ]);
  });

  test("drops a cut-off link target mid-sentence without making a chip of it", () => {
    expect(linkifyText("See [the worker](scuttle-thread://t_1 for details", known([]))).toEqual([
      { kind: "text", text: "See the worker for details" },
    ]);
  });

  test("keeps brackets that are not a cut-off link", () => {
    expect(linkifyText("AID-30: call cb[0](", known(["AID-30"]))).toEqual([
      { kind: "entity", ref: { kind: "issue", key: "AID-30" }, text: "AID-30" },
      { kind: "text", text: ": call cb[0](" },
    ]);
  });

  test("makes no chip of a cut-off target whose label was split off by formatting", () => {
    expect(linkifyText("](scuttle-thread://t_1", known([]))).toEqual([
      { kind: "text", text: "](scuttle-thread://t_1" },
    ]);
  });

  test("leaves a cut-off link in a person's own message as they typed it", () => {
    const typed = "See [notes](https://example.com/x";
    expect(linkifyText(typed, known([]), { userPlainText: true })).toEqual([
      { kind: "text", text: typed },
    ]);
  });
});

test("explicit thread environments override the current machine and single segments inherit it", () => {
  const explicit = parseThreadTarget("scuttle-thread://env_b/t1");
  const relative = parseThreadTarget("scuttle-thread://t1");
  if (!explicit || !relative) throw new Error("Expected valid thread targets.");
  expect(threadHref(explicit, "env_a")).toBe("/e/env_b/threads/t1");
  expect(threadHref(relative, "env_b")).toBe("/e/env_b/threads/t1");
  expect(threadHref(relative)).toBe("/threads/t1");
});
