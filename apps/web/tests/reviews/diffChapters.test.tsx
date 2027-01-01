import { describe, expect, test } from "bun:test";
import type { DiffChapter, ReviewDiffFile } from "@scuttle/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { chapterFiles, filesByPath } from "../../src/components/reviews/diffChapters.ts";
import { ReviewDiffView } from "../../src/components/reviews/ReviewDiffView.tsx";
import type { HunkVerdicts } from "../../src/components/supervision/useHunkVerdicts.ts";
import { makeFinding } from "./reviewFixtures.ts";

const file = (path: string): ReviewDiffFile => ({
  path,
  status: "modified",
  additions: 1,
  deletions: 0,
  patch: "",
});

const FILES = [
  file("apps/web/src/Save.tsx"),
  file("bun.lock"),
  file("packages/contracts/src/save.ts"),
];
const chapter = (
  kind: DiffChapter["kind"],
  files: ReadonlyArray<string>,
  folded = false,
): DiffChapter => ({ kind, files, additions: files.length, deletions: 0, folded });
const CHAPTERS = [
  chapter("contracts", ["packages/contracts/src/save.ts"]),
  chapter("interface", ["apps/web/src/Save.tsx"]),
  chapter("mechanical", ["bun.lock"], true),
];

const render = (over: Partial<Parameters<typeof ReviewDiffView>[0]> = {}) =>
  renderToStaticMarkup(
    <ReviewDiffView
      files={FILES}
      chapters={CHAPTERS}
      order="chapters"
      onOrderChange={() => undefined}
      findings={[]}
      running={false}
      target={null}
      verdicts={null}
      onOpenFinding={() => undefined}
      {...over}
    />,
  );

const shownFiles = (html: string) =>
  [...html.matchAll(/data-diff-file="([^"]+)"/g)].map((match) => match[1]);

describe("diff chapters", () => {
  test("lists a chapter's files in the chapter's order", () => {
    const both = chapter("core", ["bun.lock", "apps/web/src/Save.tsx", "gone.ts"]);
    expect(chapterFiles(both, FILES).map(({ path }) => path)).toEqual([
      "bun.lock",
      "apps/web/src/Save.tsx",
    ]);
    expect(filesByPath(FILES).map(({ path }) => path)).toEqual([
      "apps/web/src/Save.tsx",
      "bun.lock",
      "packages/contracts/src/save.ts",
    ]);
  });

  test("reads contracts first and keeps generated files folded", () => {
    const html = render();
    expect(shownFiles(html)).toEqual(["packages/contracts/src/save.ts", "apps/web/src/Save.tsx"]);
    expect(html).toContain("Generated and lockfiles");
    expect(html).toContain("Sort by file name");
  });

  test("opens a folded chapter that holds the linked finding", () => {
    const finding = makeFinding("f1", { filePath: "bun.lock" });
    const html = render({ findings: [finding], target: finding });
    expect(shownFiles(html)).toContain("bun.lock");
    expect(html).toContain("1 finding");
  });

  test("leaves out findings like ones already dismissed", () => {
    const noise = makeFinding("noise", {
      title: "Prefer a named constant",
      filePath: "apps/web/src/Save.tsx",
      adjudication: { placement: "suppressed", agreement: "single", votes: [] },
    });
    expect(render({ findings: [noise] })).not.toContain("Prefer a named constant");
    expect(render({ findings: [noise], target: noise })).toContain("Prefer a named constant");
  });

  test("offers hunk actions only when a thread can act on them", () => {
    const patch = "@@ -1 +1 @@ save()\n-old\n+new\n@@ -9 +9 @@\n-x\n+y\n";
    const files = [{ ...file("src/a.ts"), patch }];
    const verdicts: HunkVerdicts = {
      entryOf: ({ newStart }) => ({
        state: newStart === 9 ? "kept" : "open",
        busy: false,
        error: null,
      }),
      keep: () => undefined,
      reject: () => undefined,
      comment: () => undefined,
      undo: () => undefined,
    };
    const html = render({ files, chapters: [], verdicts });

    expect([...html.matchAll(/data-hunk-state="(\w+)"/g)].map(([, state]) => state)).toEqual([
      "open",
      "kept",
    ]);
    expect(html).toContain('aria-label="src/a.ts, line 9"');
    expect(html).toContain("save()");
    expect(render({ files, chapters: [] })).not.toContain("data-hunk-state");
  });

  test("falls back to every file by name", () => {
    expect(shownFiles(render({ order: "files" }))).toHaveLength(3);
    const ungrouped = render({ chapters: [] });
    expect(shownFiles(ungrouped)).toHaveLength(3);
    expect(ungrouped).not.toContain("Group by chapter");
  });
});
