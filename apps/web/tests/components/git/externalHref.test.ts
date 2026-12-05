import { describe, expect, test } from "bun:test";
import { externalHref } from "../../../src/components/git/gitApi.ts";

describe("externalHref", () => {
  test("accepts absolute http and https URLs", () => {
    expect(externalHref("https://github.com/scuttle/pull/1")).toBe(
      "https://github.com/scuttle/pull/1",
    );
    expect(externalHref("http://127.0.0.1:8765/l14-link")).toBe("http://127.0.0.1:8765/l14-link");
  });

  test.each([
    ["javascript:alert(1)"],
    ["data:text/html,<p>hi</p>"],
    ["file:///etc/passwd"],
    ["mailto:someone@example.com"],
    ["#section"],
    ["/threads/thread-1"],
    ["docs/readme.md"],
    [""],
  ])("rejects %p", (raw) => {
    expect(externalHref(raw)).toBeNull();
  });

  test("rejects a missing href", () => {
    expect(externalHref(null)).toBeNull();
  });
});
