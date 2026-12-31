import { describe, expect, test } from "bun:test";
import { planStepNumbers } from "../../../src/components/supervision/planCheckpoint.ts";
import { editedPlan, parsePlan } from "../../../src/components/supervision/planText.ts";

const PLAN = [
  "## Port the parser",
  "",
  "1. Move `lexer.ts` and src/parse/ast.ts",
  "2. Update src/parse/ast.ts again",
  "   - Keep the tests",
  "3. Hand docs to 3 workers, see https://example.com/docs/guide.html",
].join("\n");

describe("parsePlan", () => {
  test("shows each line without its Markdown marker", () => {
    expect(parsePlan(PLAN).lines.map((line) => line.text)).toEqual([
      "Port the parser",
      "Move `lexer.ts` and src/parse/ast.ts",
      "Update src/parse/ast.ts again",
      "Keep the tests",
      "Hand docs to 3 workers, see https://example.com/docs/guide.html",
    ]);
  });

  test("numbers top-level steps only", () => {
    expect(planStepNumbers(parsePlan(PLAN).lines)).toEqual([null, 1, 2, null, 3]);
  });

  test("counts each named file once and leaves links out", () => {
    expect(parsePlan(PLAN).scope).toEqual({ files: 2, workers: 3 });
    expect(parsePlan("Tidy the copy, e.g. the title").scope).toEqual({ files: 0, workers: 0 });
  });
});

describe("editedPlan", () => {
  test("is null while nothing changed", () => {
    const plan = parsePlan(PLAN);
    expect(editedPlan(plan, plan.lines)).toBeNull();
  });

  test("puts the markers back and renumbers around an added line", () => {
    const plan = parsePlan(PLAN);
    const [title, first, second, nested, last] = plan.lines;
    if (!title || !first || !second || !nested || !last) throw new Error("Missing plan lines.");
    const steps = [
      title,
      first,
      { id: "added-1", kind: "step" as const, text: "Run the tests" },
      second,
      nested,
      last,
    ];

    expect(editedPlan(plan, steps)).toBe(
      [
        "## Port the parser",
        "",
        "1. Move `lexer.ts` and src/parse/ast.ts",
        "2. Run the tests",
        "3. Update src/parse/ast.ts again",
        "   - Keep the tests",
        "4. Hand docs to 3 workers, see https://example.com/docs/guide.html",
      ].join("\n"),
    );
  });
});
