import { describe, expect, test } from "bun:test";
import { primaryDestinationOf } from "../../../src/components/shell/destinations.ts";
import {
  matchSearchPages,
  SEARCH_TOOLS,
  stepInToolGrid,
  TOOL_COLUMNS,
} from "../../../src/components/shell/searchPages.ts";

const ids = (query: string) => matchSearchPages(query).map((page) => page.id);

describe("matchSearchPages", () => {
  test("offers Issues for an issues query", () => {
    expect(ids("issues")).toEqual(["issues"]);
    expect(ids("Iss")).toEqual(["issues"]);
  });

  test.each([
    ["home", "new-thread"],
    ["work", "work"],
    ["agents", "agents"],
    ["reviews", "reviews"],
    ["pull requests", "pulls"],
    ["prs", "pulls"],
    ["automations", "automations"],
    ["agent stack", "agent-stack"],
    ["skills", "agent-stack"],
    ["standards", "agent-stack-instructions"],
    ["harness", "agent-stack-sync"],
    ["model stack", "model-stack"],
    ["lens", "lens"],
    ["design canvas", "design-canvas"],
    ["ssh", "ssh"],
    ["hatch", "ssh"],
    ["connect", "connect"],
  ])("reaches what a %s query names", (query, id) => {
    expect(ids(query)).toContain(id);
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
    expect(matchSearchPages("issues")[0]?.target).toEqual({ kind: "page", to: "/issues" });
    expect(matchSearchPages("instructions")[0]?.target).toEqual({
      kind: "agent-stack",
      search: { view: "instructions" },
    });
    expect(matchSearchPages("settings")[0]?.target).toEqual({
      kind: "settings",
      section: "general",
    });
  });
});

describe("tools off the sidebar", () => {
  test("all sit in the grid an empty ⌘K shows", () => {
    expect(SEARCH_TOOLS.map((tool) => tool.id).toSorted()).toEqual([
      "agent-stack",
      "automations",
      "connect",
      "design-canvas",
      "devices",
      "issues",
      "lens",
      "model-stack",
      "ssh",
    ]);
  });

  test("each is found by typing its own label", () => {
    for (const tool of SEARCH_TOOLS) {
      expect(ids(tool.label)).toContain(tool.id);
    }
  });
});

describe("stepInToolGrid", () => {
  const grid = { start: 4, count: 8 };

  test("moves by one sideways and by a row up and down", () => {
    expect(stepInToolGrid("ArrowRight", 4, grid)).toBe(5);
    expect(stepInToolGrid("ArrowDown", 4, grid)).toBe(4 + TOOL_COLUMNS);
    expect(stepInToolGrid("ArrowUp", 4 + TOOL_COLUMNS, grid)).toBe(4);
  });

  test("leaves the grid up and down, and stops at its sides", () => {
    expect(stepInToolGrid("ArrowUp", 5, grid)).toBe(3);
    expect(stepInToolGrid("ArrowDown", 11, grid)).toBe(12);
    expect(stepInToolGrid("ArrowLeft", 4, grid)).toBe(4);
    expect(stepInToolGrid("ArrowRight", 11, grid)).toBe(11);
  });

  test("has no say outside the grid or over other keys", () => {
    expect(stepInToolGrid("ArrowDown", 3, grid)).toBeNull();
    expect(stepInToolGrid("ArrowDown", 12, grid)).toBeNull();
    expect(stepInToolGrid("Enter", 4, grid)).toBeNull();
  });
});

describe("primaryDestinationOf", () => {
  test("lights one of four destinations, and keeps the old routes under theirs", () => {
    expect(["/", "/work", "/agents", "/reviews"].map(primaryDestinationOf)).toEqual([
      "new-thread",
      "work",
      "agents",
      "reviews",
    ]);
    expect(primaryDestinationOf("/pulls")).toBe("reviews");
    expect(primaryDestinationOf("/issues")).toBe("work");
    expect(primaryDestinationOf("/settings/general")).toBeNull();
  });
});
