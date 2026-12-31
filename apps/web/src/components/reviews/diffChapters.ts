import type {
  DiffChapter,
  DiffChapterKind,
  ReviewDiffFile,
  ReviewFinding,
} from "@scuttle/contracts";

export type DiffOrder = "chapters" | "files";

export const CHAPTER_LABEL: Record<DiffChapterKind, string> = {
  contracts: "Contracts",
  core: "Core logic",
  interface: "Wiring and UI",
  tests: "Tests",
  docs: "Docs",
  mechanical: "Generated and lockfiles",
};

export const filesByPath = (files: ReadonlyArray<ReviewDiffFile>): ReadonlyArray<ReviewDiffFile> =>
  files.toSorted((a, b) => a.path.localeCompare(b.path));

export const chapterFiles = (
  chapter: DiffChapter,
  files: ReadonlyArray<ReviewDiffFile>,
): ReadonlyArray<ReviewDiffFile> =>
  chapter.files.flatMap((path) => files.find((file) => file.path === path) ?? []);

export const findingsInChapter = (
  chapter: DiffChapter,
  findings: ReadonlyArray<ReviewFinding>,
): number => findings.filter((finding) => chapter.files.includes(finding.filePath)).length;
