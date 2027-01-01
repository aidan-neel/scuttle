import { ChevronRight as ChevronRightIcon } from "@mynaui/icons-react";
import type { DiffChapter, ReviewDiffFile, ReviewFinding } from "@scuttle/contracts";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import type { HunkVerdicts } from "@/components/supervision/useHunkVerdicts.ts";
import { cn } from "@/lib/utils.ts";
import {
  CHAPTER_LABEL,
  chapterFiles,
  type DiffOrder,
  filesByPath,
  findingsInChapter,
} from "./diffChapters.ts";
import { DiffFileSection, type OpenFinding } from "./DiffFileSection.tsx";
import { groupFindings } from "./reviewModel.ts";

const scrollToFinding = (container: HTMLElement, finding: ReviewFinding) => {
  const file = container.querySelector<HTMLElement>(
    `[data-diff-file="${CSS.escape(finding.filePath)}"]`,
  );
  const line = file?.querySelector(`[data-diff-line="${finding.startLine ?? ""}"]`);
  const card = file?.querySelector(`[data-diff-finding="${CSS.escape(finding.id)}"]`);
  if (line ?? card) (line ?? card)?.scrollIntoView({ block: "center" });
  else file?.scrollIntoView({ block: "start" });
};

export function ReviewDiffView({
  files,
  chapters,
  order,
  onOrderChange,
  findings,
  running,
  target,
  verdicts,
  onOpenFinding,
}: {
  readonly files: ReadonlyArray<ReviewDiffFile>;
  /** Empty when the server does not group the diff. */
  readonly chapters: ReadonlyArray<DiffChapter>;
  readonly order: DiffOrder;
  readonly onOrderChange: (order: DiffOrder) => void;
  readonly findings: ReadonlyArray<ReviewFinding>;
  readonly running: boolean;
  /** The finding whose lines to show first. */
  readonly target: ReviewFinding | null;
  readonly verdicts: HunkVerdicts | null;
  readonly onOpenFinding: OpenFinding;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const targetRef = useRef(target);
  const { ranked, collapsed } = groupFindings(findings, { state: "open", severity: "all" });
  const open = [...ranked, ...collapsed];
  const shown =
    target === null || open.some((finding) => finding.id === target.id) ? open : [...open, target];

  useLayoutEffect(() => {
    if (ref.current === null || targetRef.current === null) return;
    scrollToFinding(ref.current, targetRef.current);
  }, []);

  if (files.length === 0) {
    return (
      <p className="py-16 text-center text-body text-fg-muted">
        {running ? "The diff appears once the review has read it" : "No changed files"}
      </p>
    );
  }

  const chaptered = order === "chapters" && chapters.length > 0;
  const section = (file: ReviewDiffFile) => (
    <DiffFileSection
      key={file.path}
      file={file}
      findings={shown.filter((finding) => finding.filePath === file.path)}
      targeted={target?.filePath === file.path}
      verdicts={verdicts}
      onOpenFinding={onOpenFinding}
    />
  );

  return (
    <div ref={ref} className="flex flex-col gap-3 px-6 pt-3 pb-10">
      {chapters.length > 0 && (
        <div className="-mb-1 flex justify-end">
          <Button
            tabIndex={0}
            variant="ghost"
            size="sm"
            onClick={() => onOrderChange(chaptered ? "files" : "chapters")}
          >
            {chaptered ? "Sort by file name" : "Group by chapter"}
          </Button>
        </div>
      )}
      {chaptered
        ? chapters.map((chapter) => (
            <ChapterSection
              key={chapter.kind}
              chapter={chapter}
              findingCount={findingsInChapter(chapter, open)}
              targeted={target !== null && chapter.files.includes(target.filePath)}
            >
              {chapterFiles(chapter, files).map(section)}
            </ChapterSection>
          ))
        : filesByPath(files).map(section)}
    </div>
  );
}

function ChapterSection({
  chapter,
  findingCount,
  targeted,
  children,
}: {
  readonly chapter: DiffChapter;
  readonly findingCount: number;
  readonly targeted: boolean;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(targeted || !chapter.folded);
  const label = CHAPTER_LABEL[chapter.kind];
  const count = chapter.files.length;

  return (
    <section aria-label={label} data-diff-chapter={chapter.kind} className="flex flex-col gap-2">
      <button
        type="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="group -ml-2 flex h-8 cursor-pointer items-center gap-2 rounded-control px-2 text-left text-label text-fg-muted outline-none focus-visible:shadow-focus"
      >
        <Icon
          icon={ChevronRightIcon}
          className={cn(
            "size-3.5 shrink-0 transition-[rotate,color] duration-150 ease-out group-hover:text-fg",
            open && "rotate-90",
          )}
        />
        <span className="text-body font-medium text-fg">{label}</span>
        <span className="tabular-nums">{count === 1 ? "1 file" : `${count} files`}</span>
        {findingCount > 0 && (
          <span className="text-fg-secondary tabular-nums">
            {findingCount === 1 ? "1 finding" : `${findingCount} findings`}
          </span>
        )}
        <span className="ml-auto shrink-0 font-mono text-meta tabular-nums">
          +{chapter.additions} −{chapter.deletions}
        </span>
      </button>
      {open && <div className="flex flex-col gap-3">{children}</div>}
    </section>
  );
}
