import { describe, expect, test } from "bun:test";
import * as Schema from "effect/Schema";
import { RenameThreadInput, THREAD_TITLE_MAX_LENGTH } from "../src/thread.ts";

const decode = Schema.decodeUnknownSync(RenameThreadInput);

describe("RenameThreadInput", () => {
  test("trims surrounding whitespace from the title", () => {
    expect(decode({ title: "  Fix the sidebar  " })).toEqual({ title: "Fix the sidebar" });
  });

  test("rejects a title that is empty or only whitespace", () => {
    expect(() => decode({ title: "" })).toThrow();
    expect(() => decode({ title: " \n\t " })).toThrow();
  });

  test("rejects a title longer than the limit", () => {
    expect(decode({ title: "a".repeat(THREAD_TITLE_MAX_LENGTH) }).title).toHaveLength(
      THREAD_TITLE_MAX_LENGTH,
    );
    expect(() => decode({ title: "a".repeat(THREAD_TITLE_MAX_LENGTH + 1) })).toThrow();
  });

  test("rejects a missing title", () => {
    expect(() => decode({})).toThrow();
  });
});
