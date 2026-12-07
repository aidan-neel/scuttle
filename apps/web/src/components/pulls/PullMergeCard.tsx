import { GitMerge as GitMergeIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { PrMergeMethod } from "@scuttle/contracts";
import { useState } from "react";
import { type Feedback, FeedbackLine } from "@/components/git/fields.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { SegmentedControl } from "@/components/ui/SegmentedControl.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { cn } from "@/lib/utils.ts";
import {
  MERGE_METHODS,
  type MergeAvailability,
  type MergeFacts,
  mergeAvailability,
  mergeButtonLabel,
} from "./pullMergeState.ts";
import type { PullRequestEntry } from "./pullRequestGroups.ts";

type Phase = "idle" | "confirm" | "busy";

const shortSha = (sha: string) => sha.slice(0, 7);

const summary = (
  availability: Exclude<MergeAvailability, { readonly kind: "hidden" }>,
  base: string,
) => {
  if (availability.kind === "loading") {
    return {
      dot: "bg-fg-faint",
      title: "Checking merge status",
      detail: "Reading the head commit…",
    };
  }
  if (availability.kind === "blocked") {
    return { dot: "bg-danger", title: availability.title, detail: availability.reason };
  }
  const sha = shortSha(availability.headSha);
  if (availability.auto) {
    return {
      dot: "bg-warning",
      title: "Checks still running",
      detail: `Auto-merge lands ${sha} into ${base} once required checks pass.`,
    };
  }
  return {
    dot: "bg-success",
    title: "Ready to merge",
    detail: `Merges ${sha} into ${base}. Branch protection still applies.`,
  };
};

export function PullMergeCard({
  entry,
  facts,
  onMerged,
}: {
  readonly entry: PullRequestEntry;
  readonly facts: MergeFacts | null;
  readonly onMerged: () => void;
}) {
  const [method, setMethod] = useState<PrMergeMethod>("squash");
  const [phase, setPhase] = useState<Phase>("idle");
  const [feedback, setFeedback] = useState<Feedback>(null);
  const availability = mergeAvailability(facts);

  if (availability.kind === "hidden") {
    return feedback === null ? null : <FeedbackLine feedback={feedback} />;
  }

  const ready = availability.kind === "ready" ? availability : null;
  const view = summary(availability, entry.pull.baseBranch);
  const label = mergeButtonLabel(method, ready?.auto === true);

  const merge = async () => {
    if (ready === null) return;
    setPhase("busy");
    setFeedback(null);
    try {
      const api = await getPlatformApi();
      const result = await api.mergePr({
        projectId: entry.projectId,
        url: entry.pull.url,
        expectedHeadSha: ready.headSha,
        method,
        ...(ready.auto ? { auto: true } : {}),
      });
      setFeedback({ tone: "ok", text: result.message });
      onMerged();
    } catch (cause) {
      setFeedback({
        tone: "error",
        text: describeApiError(cause, "Could not merge this pull request."),
      });
    }
    setPhase("idle");
  };

  const mergeButton = (
    <Button
      variant="primary"
      size="md"
      disabled={ready === null || phase === "busy"}
      onClick={() => setPhase("confirm")}
    >
      <Icon icon={GitMergeIcon} />
      {label}
    </Button>
  );

  return (
    <section
      aria-label="Merge pull request"
      data-merge-state={availability.kind}
      className="flex flex-col gap-2 rounded-card border border-edge bg-panel px-4 py-3"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
        <div className="flex min-w-48 flex-1 flex-col gap-0.5">
          <p className="flex items-center gap-2 text-body font-medium text-fg">
            <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", view.dot)} />
            {view.title}
          </p>
          <p className="text-meta text-fg-muted">{view.detail}</p>
        </div>
        <SegmentedControl
          label="Merge method"
          value={method}
          options={MERGE_METHODS}
          onValueChange={setMethod}
          disabled={ready === null || phase !== "idle"}
          className="w-56 shrink-0"
        />
        {phase === "idle" || ready === null ? (
          <Tooltip content={ready === null ? view.detail : null}>
            <span tabIndex={ready === null ? 0 : -1} className="inline-flex rounded-control">
              {mergeButton}
            </span>
          </Tooltip>
        ) : (
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="md"
              disabled={phase === "busy"}
              onClick={() => setPhase("idle")}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              size="md"
              disabled={phase === "busy"}
              onClick={() => void merge()}
            >
              {phase === "busy" ? "Merging…" : `Confirm ${label.toLowerCase()}`}
            </Button>
          </div>
        )}
      </div>
      <FeedbackLine feedback={feedback} />
    </section>
  );
}
