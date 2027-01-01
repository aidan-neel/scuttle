import { MousePointerClick as MousePointerClickIcon } from "@mynaui/icons-react";
import type { HunkVerdict, ReviewDetail, ReviewFinding, ReviewProof } from "@scuttle/contracts";
import { useState } from "react";
import type { Loadable } from "@/components/reviews/useReviews.ts";
import type { GalleryImage } from "@/components/thread/markdownImages.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { CaptainDiffPanel, type DiffTarget } from "./CaptainDiffPanel.tsx";
import { CaptainProofCard } from "./CaptainProofCard.tsx";
import { CrossVendorFindingsRail } from "./CrossVendorFindingsRail.tsx";
import { findingReviewers, sortedFindings } from "./findingVotes.ts";
import { ReviewVerdictHeader, reviewVerdictKind } from "./ReviewVerdictHeader.tsx";
import type { VerdictWriter } from "./useHunkTasks.ts";

/** Starts picking an element in the Preview tab, to prompt about it. */
export interface PointAndPrompt {
  readonly active: boolean;
  readonly onToggle: () => void;
}

function PointAndPromptButton({ active, onToggle }: PointAndPrompt) {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label="Point and prompt"
      aria-pressed={active}
      className={active ? "size-[1.875rem] bg-(--wash-strong) text-fg" : "size-[1.875rem]"}
      onClick={onToggle}
    >
      <Icon icon={MousePointerClickIcon} />
    </Button>
  );
}

export type TabTask =
  | { readonly kind: "rerun" | "fix-all" | "proof" }
  | { readonly kind: "fix" | "dismiss"; readonly findingId: string };

export interface TabTaskState {
  readonly pending: TabTask | null;
  /** The last action that failed. */
  readonly failure: { readonly task: TabTask; readonly message: string } | null;
}

export const IDLE_TASK: TabTaskState = { pending: null, failure: null };

export interface CaptainDiffReviewViewProps extends VerdictWriter {
  readonly detail: ReviewDetail;
  readonly proof: Loadable<ReviewProof>;
  readonly verdicts: Loadable<ReadonlyArray<HunkVerdict>>;
  readonly threadId: string | null;
  readonly screenshots?: ReadonlyArray<GalleryImage> | undefined;
  readonly pointAndPrompt?: PointAndPrompt | undefined;
  readonly task?: TabTaskState;
  readonly onRerun: () => void;
  readonly onRunProof: () => void;
  readonly onFixAll: (findings: ReadonlyArray<ReviewFinding>) => void;
  readonly onFix: (finding: ReviewFinding) => void;
  readonly onDismiss: (finding: ReviewFinding) => void;
}

const messageFor = ({ failure }: TabTaskState, ...kinds: ReadonlyArray<TabTask["kind"]>) =>
  failure !== null && kinds.includes(failure.task.kind) ? failure.message : null;

export function CaptainDiffReviewView({
  detail,
  proof,
  verdicts,
  threadId,
  screenshots,
  pointAndPrompt,
  task = IDLE_TASK,
  onRerun,
  onRunProof,
  onFixAll,
  onFix,
  onDismiss,
  onSaveVerdict,
  onDeleteVerdict,
}: CaptainDiffReviewViewProps) {
  const { review, findings, diffFiles } = detail;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [target, setTarget] = useState<DiffTarget | null>(null);
  const verdict = reviewVerdictKind(review);
  const reviewers = findingReviewers(review, findings);
  const open = sortedFindings(findings, reviewers);
  const { pending } = task;
  const pendingFinding = pending !== null && "findingId" in pending ? pending.findingId : null;

  const select = (finding: ReviewFinding) => {
    setSelectedId(finding.id);
    setTarget({ filePath: finding.filePath, line: finding.startLine ?? null });
  };

  return (
    <div className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto @2xl:overflow-hidden">
        <ReviewVerdictHeader
          verdict={verdict}
          title={review.title}
          additions={diffFiles.reduce((total, file) => total + file.additions, 0)}
          deletions={diffFiles.reduce((total, file) => total + file.deletions, 0)}
          fileCount={diffFiles.length}
          fixableCount={open.length}
          busy={pending !== null}
          error={
            messageFor(task, "rerun", "fix-all") ??
            (verdict === "failed" ? (review.error ?? null) : null)
          }
          tools={pointAndPrompt !== undefined && <PointAndPromptButton {...pointAndPrompt} />}
          onRerun={onRerun}
          onFixAll={() => onFixAll(open)}
        />
        <CaptainProofCard
          state={proof}
          threadId={threadId}
          screenshots={screenshots}
          starting={pending?.kind === "proof"}
          error={messageFor(task, "proof")}
          onRun={onRunProof}
        />
        {verdicts.kind === "error" && (
          <div
            role="alert"
            className="mx-3.5 mt-3 flex shrink-0 items-center gap-2 text-label text-danger"
          >
            <span className="min-w-0 flex-1 truncate">{verdicts.message}</span>
            <Button variant="ghost" size="sm" className="px-2" onClick={verdicts.retry}>
              Retry
            </Button>
          </div>
        )}
        <div className="flex flex-col-reverse justify-end gap-3 px-3.5 pt-3.5 @2xl:min-h-0 @2xl:flex-1 @2xl:flex-row @2xl:justify-start">
          <CaptainDiffPanel
            files={diffFiles}
            verdicts={verdicts.kind === "ready" ? verdicts.value : []}
            verdictsReady={verdicts.kind === "ready"}
            target={target}
            onSaveVerdict={onSaveVerdict}
            onDeleteVerdict={onDeleteVerdict}
          />
          <CrossVendorFindingsRail
            findings={findings}
            reviewers={reviewers}
            selectedId={selectedId}
            pendingId={pendingFinding}
            locked={pending !== null}
            error={
              task.failure !== null &&
              "findingId" in task.failure.task &&
              task.failure.task.findingId === selectedId
                ? task.failure.message
                : null
            }
            emptyLabel={verdict === "reviewing" ? "None yet" : "No findings"}
            onSelect={select}
            onFix={onFix}
            onDismiss={onDismiss}
          />
        </div>
      </div>
    </div>
  );
}
