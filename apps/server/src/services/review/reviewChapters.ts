import {
  DIFF_CHAPTER_KINDS,
  type DiffChapter,
  type DiffChapterKind,
  type ReviewDiffFile,
} from "@scuttle/contracts";

const LOCKFILE =
  /(?:^|\/)(?:bun\.lockb?|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|cargo\.lock|go\.sum|poetry\.lock|uv\.lock|pipfile\.lock|gemfile\.lock|composer\.lock|podfile\.lock|package\.resolved|flake\.lock)$/;
const GENERATED =
  /(?:^|\/)(?:dist|build|vendor|generated|__generated__|__snapshots__)\/|\.(?:gen|generated|g|pb|min)\.\w+$|_pb2?\.\w+$|\.snap$|\.map$/;
const TEST =
  /(?:^|\/)(?:tests?|__tests__|specs?|e2e|fixtures|testdata)\/|[._-](?:test|spec)\.\w+$|(?:^|\/)test_[^/]+\.py$/;
const DOCS = /\.(?:md|mdx|rst|adoc|txt)$|(?:^|\/)(?:docs|license|changelog)(?:\/|$)/;
const CONTRACT =
  /(?:^|\/)(?:contracts?|schemas?|migrations?|protos?|persistence|types)(?:\/|\.)|(?:schemas?|contracts?|migrations?|types)\.\w+$|\.(?:proto|graphql|gql|sql|prisma|d\.ts)$|openapi[^/]*\.(?:ya?ml|json)$/;
const INTERFACE =
  /\.(?:tsx|jsx|vue|svelte|astro|css|scss|less|html|swift|kt|xib|storyboard)$|(?:^|\/)(?:components?|routes?|pages?|views?|screens?|ui|layouts?|styles?)\/|(?:^|\/)(?:app|main|index|routes?|router|\w*(?:routes?|layer|wiring))\.\w+$/;
const IMPORT_LINE =
  /^(?:import\b.*|export\b.*\bfrom\b.*|use\s.+;|from\s.+\simport\s.+|\}\s*from\b.*)$/;

const generatedHeader = (patch: string) =>
  /^[+ ].{0,8}(?:@generated|code generated .*do not edit|this file is (?:auto-?)?generated)/im.test(
    patch.slice(0, 2000),
  );

const compact = (lines: ReadonlyArray<string>) => lines.join("").replace(/\s+/g, "");

/** True when the change only moves imports or whitespace around, or renames the file. */
const isMechanicalEdit = (file: ReviewDiffFile): boolean => {
  const hunks = file.patch.slice(Math.max(0, file.patch.search(/^@@ /m)));
  if (file.status === "renamed" && file.additions + file.deletions === 0) return true;
  if (file.status !== "modified" && file.status !== "renamed") return false;
  const lines = hunks.split("\n");
  const changed = (sign: string) =>
    lines.filter((line) => line.startsWith(sign)).map((line) => line.slice(1).trim());
  const added = changed("+").filter(Boolean);
  const removed = changed("-").filter(Boolean);
  if (added.length + removed.length === 0) return true;
  if ([...added, ...removed].every((line) => IMPORT_LINE.test(line))) return true;
  return !/\.(?:py|ya?ml|md|mdx|haml|pug)$/i.test(file.path) && compact(added) === compact(removed);
};

const chapterOf = (file: ReviewDiffFile): DiffChapterKind => {
  const path = file.path.toLowerCase();
  if (LOCKFILE.test(path) || GENERATED.test(path) || generatedHeader(file.patch))
    return "mechanical";
  if (isMechanicalEdit(file)) return "mechanical";
  if (TEST.test(path)) return "tests";
  if (DOCS.test(path)) return "docs";
  if (CONTRACT.test(path)) return "contracts";
  return INTERFACE.test(path) ? "interface" : "core";
};

/** Orders a change the way it was reasoned about: what it promises, how it works, then its proof. */
export const diffChapters = (files: ReadonlyArray<ReviewDiffFile>): DiffChapter[] => {
  const placed = files.map((file) => ({ file, kind: chapterOf(file) }));
  return DIFF_CHAPTER_KINDS.flatMap((kind) => {
    const members = placed.flatMap((entry) => (entry.kind === kind ? [entry.file] : []));
    if (members.length === 0) return [];
    const size = (file: ReviewDiffFile) => file.additions + file.deletions;
    const sorted = members.toSorted((a, b) => size(b) - size(a) || a.path.localeCompare(b.path));
    return [
      {
        kind,
        files: sorted.map((file) => file.path),
        additions: members.reduce((sum, file) => sum + file.additions, 0),
        deletions: members.reduce((sum, file) => sum + file.deletions, 0),
        folded: kind === "mechanical",
      },
    ];
  });
};
