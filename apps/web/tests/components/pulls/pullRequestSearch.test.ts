import { describe, expect, test } from "bun:test";
import { matchesPullQuery } from "../../../src/components/pulls/pullRequestSearch.ts";
import { makeEntry } from "../../support/pullRequestFixtures.ts";

const entry = makeEntry(
  9047,
  { title: "Cache node modules", author: "YoavCodes" },
  "TanStack/router",
);

describe("matchesPullQuery", () => {
  test("matches every pull request when the query is blank", () => {
    expect(matchesPullQuery(entry, "   ")).toBe(true);
  });

  test("matches the title case-insensitively", () => {
    expect(matchesPullQuery(entry, "cache NODE")).toBe(true);
  });

  test("matches the bare number, #number, repo#number, and owner/repo#number", () => {
    for (const query of ["9047", "#9047", "router#9047", "tanstack/router#9047"]) {
      expect(matchesPullQuery(entry, query)).toBe(true);
    }
  });

  test("matches the author login and the repository or project name", () => {
    for (const query of ["yoavcodes", "router", "electrobun-app"]) {
      expect(matchesPullQuery(entry, query)).toBe(true);
    }
  });

  test("matches a GitLab merge request by !number", () => {
    expect(matchesPullQuery({ ...entry, forge: "gitlab" }, "!9047")).toBe(true);
  });

  test("does not match an unrelated number or a pull request without an author", () => {
    expect(matchesPullQuery(entry, "#9048")).toBe(false);
    expect(matchesPullQuery(makeEntry(1, { author: null }), "yoavcodes")).toBe(false);
  });
});
