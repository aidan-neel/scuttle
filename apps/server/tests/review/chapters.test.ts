import { expect, it } from "bun:test";
import type { ReviewDiffFile } from "@scuttle/contracts";
import { diffChapters } from "../../src/services/review/reviewChapters.ts";

const file = (
  path: string,
  body: ReadonlyArray<string> = ["+const value = compute();"],
  status: ReviewDiffFile["status"] = "modified",
): ReviewDiffFile => ({
  path,
  status,
  additions: body.filter((line) => line.startsWith("+")).length,
  deletions: body.filter((line) => line.startsWith("-")).length,
  patch: [`diff --git a/${path} b/${path}`, "@@ -1 +1 @@", ...body].join("\n"),
});

it("orders a change by intent and folds what nobody wrote by hand", () => {
  const chapters = diffChapters([
    file("bun.lock"),
    file("apps/web/src/components/Login.tsx"),
    file("apps/server/tests/login.test.ts"),
    file("README.md"),
    file("packages/contracts/src/login.ts"),
    file("apps/server/src/services/login.ts"),
  ]);
  expect(chapters.map(({ kind, files, folded }) => [kind, files[0], folded])).toEqual([
    ["contracts", "packages/contracts/src/login.ts", false],
    ["core", "apps/server/src/services/login.ts", false],
    ["interface", "apps/web/src/components/Login.tsx", false],
    ["tests", "apps/server/tests/login.test.ts", false],
    ["docs", "README.md", false],
    ["mechanical", "bun.lock", true],
  ]);
});

it("treats import moves, reindents and pure renames as mechanical", () => {
  const chapters = diffChapters([
    file("src/imports.ts", ['-import { a } from "./a";', '+import { a } from "./b";']),
    file("src/indent.ts", ["-  run();", "+    run();"]),
    file("src/renamed.ts", [], "renamed"),
    file("src/logic.ts", ["-run();", "+run(true);"]),
  ]);
  expect(chapters.find(({ kind }) => kind === "mechanical")?.files.toSorted()).toEqual([
    "src/imports.ts",
    "src/indent.ts",
    "src/renamed.ts",
  ]);
  expect(chapters.find(({ kind }) => kind === "core")?.files).toEqual(["src/logic.ts"]);
});

it("keeps an indent change in Python, where it changes meaning", () => {
  const [chapter] = diffChapters([file("app/run.py", ["-  run()", "+    run()"])]);
  expect(chapter?.kind).toBe("core");
});

it("puts every file in exactly one chapter, largest first", () => {
  const files = [file("src/a.ts"), file("src/b.ts", ["+one();", "+two();"]), file("src/c.test.ts")];
  const chapters = diffChapters(files);
  expect(chapters.flatMap((chapter) => chapter.files)).toHaveLength(files.length);
  expect(chapters[0]).toMatchObject({ files: ["src/b.ts", "src/a.ts"], additions: 3 });
});
