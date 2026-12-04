import { describe, expect, test } from "bun:test";
import { nextThreadTitle } from "../../../src/components/shell/ThreadTitleInput.tsx";

describe("nextThreadTitle", () => {
  test("returns the trimmed draft when it changes the title", () => {
    expect(nextThreadTitle("Old title", "  New title  ")).toBe("New title");
  });

  test("returns null when the draft is blank or unchanged", () => {
    expect(nextThreadTitle("Old title", "   ")).toBeNull();
    expect(nextThreadTitle("Old title", "")).toBeNull();
    expect(nextThreadTitle("Old title", " Old title ")).toBeNull();
  });
});
