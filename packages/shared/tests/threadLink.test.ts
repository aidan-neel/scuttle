import { describe, expect, test } from "bun:test";
import {
  formatThreadHref,
  formatThreadMarkdownLink,
  parseThreadLinkTarget,
} from "../src/threadLink.ts";

describe("parseThreadLinkTarget", () => {
  test("parses one-segment and two-segment scuttle-thread links", () => {
    expect(parseThreadLinkTarget("scuttle-thread://thr_abc-123")).toEqual({
      threadId: "thr_abc-123",
    });
    expect(parseThreadLinkTarget("scuttle-thread://env_1/thr_abc-123")).toEqual({
      environmentId: "env_1",
      threadId: "thr_abc-123",
    });
  });

  test("parses in-app thread paths with and without an environment", () => {
    expect(parseThreadLinkTarget("/threads/abc123?x=1")).toEqual({ threadId: "abc123" });
    expect(parseThreadLinkTarget("/e/env_1/threads/thr_2#frag")).toEqual({
      environmentId: "env_1",
      threadId: "thr_2",
    });
  });

  test("decodes URI components safely", () => {
    expect(parseThreadLinkTarget("scuttle-thread://env%20one/thread%20two")).toEqual({
      environmentId: "env one",
      threadId: "thread two",
    });
    expect(parseThreadLinkTarget("/e/env%2B1/threads/thr%20two")?.environmentId).toBe("env+1");
  });

  test("rejects empty, malformed, and traversal segments", () => {
    for (const href of [
      "scuttle-thread://",
      "scuttle-thread:///abc",
      "scuttle-thread://../abc",
      "scuttle-thread://env/..",
      "scuttle-thread://env%2Fbad/thread",
      "scuttle-thread://%E0%A4%A",
      "scuttle-thread://bad id",
      "/threads/",
      "/threads/a/b",
      "/e//threads/t",
      "/e/env/other/t",
      "/e/env/threads/..",
      "https://example.com/threads/abc",
    ]) {
      expect(parseThreadLinkTarget(href)).toBeNull();
    }
  });
});

describe("thread link formatting", () => {
  test("formats one-segment and two-segment hrefs with encoding", () => {
    expect(formatThreadHref("thr_1")).toBe("scuttle-thread://thr_1");
    expect(formatThreadHref("thr_1", null)).toBe("scuttle-thread://thr_1");
    expect(formatThreadHref("thr_1", "")).toBe("scuttle-thread://thr_1");
    expect(formatThreadHref("thr 1", "env 1")).toBe("scuttle-thread://env%201/thr%201");
    expect(parseThreadLinkTarget(formatThreadHref("thr 1", "env 1"))).toEqual({
      environmentId: "env 1",
      threadId: "thr 1",
    });
  });

  test("escapes markdown link titles and defaults an empty title", () => {
    expect(formatThreadMarkdownLink("", "thr_1")).toBe("[Thread](scuttle-thread://thr_1)");
    expect(formatThreadMarkdownLink("  ", "thr_1", "env_1")).toBe(
      "[Thread](scuttle-thread://env_1/thr_1)",
    );
    expect(formatThreadMarkdownLink("Fix [bug] now", "thr_1")).toBe(
      "[Fix \\[bug\\] now](scuttle-thread://thr_1)",
    );
  });
});
