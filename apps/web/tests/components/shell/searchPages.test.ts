import { describe, expect, test } from "bun:test";
import { matchSearchPages } from "../../../src/components/shell/searchPages.ts";

const ids = (query: string) => matchSearchPages(query).map((page) => page.id);

describe("matchSearchPages", () => {
  test("offers Issues for an issues query", () => {
    expect(ids("issues")).toEqual(["issues"]);
    expect(ids("Iss")).toEqual(["issues"]);
  });

  test("offers no page for the hidden Pull requests and Skills screens", () => {
    expect(ids("pull requests")).toEqual([]);
    expect(ids("prs")).toEqual([]);
    expect(ids("skills")).toEqual([]);
  });

  test("offers Settings for a settings or preferences query", () => {
    expect(ids("settings")).toEqual(["settings"]);
    expect(ids("prefer")).toEqual(["settings"]);
  });

  test("offers no page for an empty, short or unrelated query", () => {
    expect(ids("")).toEqual([]);
    expect(ids("  ")).toEqual([]);
    expect(ids("se")).toEqual([]);
    expect(ids("pr")).toEqual([]);
    expect(ids("login bug")).toEqual([]);
  });

  test("routes each page to its screen", () => {
    expect(matchSearchPages("issues")[0]?.destination).toEqual({ to: "/issues" });
    expect(matchSearchPages("settings")[0]?.destination).toEqual({
      to: "/settings/$section",
      params: { section: "general" },
    });
  });
});
