import type { ReviewDiffFile, ReviewFinding } from "@scuttle/contracts";
import { useLayoutEffect, useRef } from "react";
import { DiffFileSection, type OpenFinding } from "./DiffFileSection.tsx";
import { filterFindings } from "./reviewModel.ts";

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
  findings,
  running,
  target,
  onOpenFinding,
}: {
  readonly files: ReadonlyArray<ReviewDiffFile>;
  readonly findings: ReadonlyArray<ReviewFinding>;
  readonly running: boolean;
  /** The finding whose lines to show first. */
  readonly target: ReviewFinding | null;
  readonly onOpenFinding: OpenFinding;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const targetRef = useRef(target);
  const open = filterFindings(findings, { state: "open", severity: "all" });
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

  return (
    <div ref={ref} className="flex flex-col gap-3 px-6 pb-10">
      {files.map((file) => (
        <DiffFileSection
          key={file.path}
          file={file}
          findings={shown.filter((finding) => finding.filePath === file.path)}
          targeted={target?.filePath === file.path}
          onOpenFinding={onOpenFinding}
        />
      ))}
    </div>
  );
}
