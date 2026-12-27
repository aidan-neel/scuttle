import { describe, expect, test } from "bun:test";
import {
  annotateDiff,
  diffCode,
  parsePatch,
  pathLanguage,
  splitPath,
} from "@/components/reviews/reviewDiff.ts";
import { makeFinding } from "./reviewFixtures.ts";

const PATCH = [
  "diff --git a/src/a.ts b/src/a.ts",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -10,3 +10,4 @@ export function save() {",
  " const body = read();",
  "-send(body);",
  "+clear();",
  "+await send(body);",
  " done();",
  "@@ -40 +41 @@",
  "-old",
  "+new",
  "\\ No newline at end of file",
  "",
].join("\n");

describe("parsePatch", () => {
  test("numbers both sides and skips the file header", () => {
    expect(parsePatch(PATCH)).toEqual([
      { kind: "hunk", text: "export function save() {" },
      { kind: "context", oldLine: 10, newLine: 10, text: "const body = read();" },
      { kind: "remove", oldLine: 11, newLine: null, text: "send(body);" },
      { kind: "add", oldLine: null, newLine: 11, text: "clear();" },
      { kind: "add", oldLine: null, newLine: 12, text: "await send(body);" },
      { kind: "context", oldLine: 12, newLine: 13, text: "done();" },
      { kind: "hunk", text: "" },
      { kind: "remove", oldLine: 40, newLine: null, text: "old" },
      { kind: "add", oldLine: null, newLine: 41, text: "new" },
    ]);
  });

  test("keeps changed lines that look like file headers", () => {
    const rows = parsePatch("@@ -1,1 +1,1 @@\n--- a comment\n+++ counter");
    expect(rows.slice(1)).toEqual([
      { kind: "remove", oldLine: 1, newLine: null, text: "-- a comment" },
      { kind: "add", oldLine: null, newLine: 1, text: "++ counter" },
    ]);
  });

  test("handles added files, Windows line endings and an empty patch", () => {
    expect(parsePatch("@@ -0,0 +1,2 @@\r\n+one\r\n+two\r\n").slice(1)).toEqual([
      { kind: "add", oldLine: null, newLine: 1, text: "one" },
      { kind: "add", oldLine: null, newLine: 2, text: "two" },
    ]);
    expect(parsePatch("")).toEqual([]);
  });

  test("joins the code without the hunk headers", () => {
    expect(diffCode(parsePatch("@@ -1,1 +1,2 @@ scope\n one\n+two"))).toBe("one\ntwo");
  });
});

describe("annotateDiff", () => {
  const rows = parsePatch(PATCH);

  test("anchors a finding below the last line it covers", () => {
    const finding = makeFinding("range", { startLine: 11, endLine: 12 });
    const { rows: annotated, outside } = annotateDiff(rows, [finding]);
    expect(annotated.flatMap((row, index) => (row.covering.length > 0 ? [index] : []))).toEqual([
      3, 4,
    ]);
    expect(annotated.flatMap((row, index) => (row.anchored.length > 0 ? [index] : []))).toEqual([
      4,
    ]);
    expect(outside).toEqual([]);
  });

  test("anchors a range that ends past the hunk to its last shown line", () => {
    const finding = makeFinding("long", { startLine: 13, endLine: 30 });
    expect(annotateDiff(rows, [finding]).rows[5]?.anchored).toEqual([finding]);
  });

  test("lists findings the patch does not show", () => {
    const elsewhere = makeFinding("elsewhere", { startLine: 200 });
    const wholeFile = makeFinding("file");
    expect(annotateDiff(rows, [elsewhere, wholeFile]).outside).toEqual([elsewhere, wholeFile]);
  });
});

test("paths split into a directory, a name and a language", () => {
  expect(splitPath("src/editor/save.ts")).toEqual({ directory: "src/editor/", name: "save.ts" });
  expect(splitPath("README.md")).toEqual({ directory: "", name: "README.md" });
  expect(pathLanguage("src/editor/save.ts")).toBe("ts");
  expect(pathLanguage("deploy/Dockerfile")).toBe("docker");
  expect(pathLanguage("LICENSE")).toBeUndefined();
});
