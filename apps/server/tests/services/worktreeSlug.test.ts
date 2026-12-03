import { describe, expect, it } from "bun:test";
import { sanitizeSlug } from "../../src/services/worktree/gitWorktree.ts";

describe("sanitizeSlug", () => {
  it("cuts long titles at a word boundary instead of mid-word", () => {
    expect(sanitizeSlug("Normalize isDefault in scuttle_capabilities model lists")).toBe(
      "normalize-isdefault-in-scuttle",
    );
  });

  it("keeps short titles whole and exactly 32-character slugs intact", () => {
    expect(sanitizeSlug("Fix sidebar")).toBe("fix-sidebar");
    expect(sanitizeSlug("abcdefghij-abcdefghij-abcdefghij")).toBe(
      "abcdefghij-abcdefghij-abcdefghij",
    );
    expect(sanitizeSlug("abcdefghij-abcdefghij-abcdefghij-more")).toBe(
      "abcdefghij-abcdefghij-abcdefghij",
    );
  });

  it("hard-cuts a single word longer than 32 characters and falls back for empty input", () => {
    expect(sanitizeSlug("a".repeat(40))).toBe("a".repeat(32));
    expect(sanitizeSlug("!!!")).toBe("thread");
  });
});
