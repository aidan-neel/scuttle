import { Minimize as MinimizeIcon } from "@mynaui/icons-react";
import type { CompactionReason, ThreadLive, ThreadTurn } from "@scuttle/contracts";
import { LiveElapsed } from "@/components/thread/crew/PresenceLine.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Shimmer } from "@/components/ui/Shimmer.tsx";
import { compactingStagePhrase } from "@/lib/livePresence.ts";

export interface CompactingNotice {
  readonly title: string;
  readonly detail: string;
  readonly since: string | null;
  readonly source: "rollover" | "provider";
}

const REASON_DETAIL: Record<CompactionReason, string> = {
  budget: "Context budget reached. Rolling over to a fresh session so the next turn stays fast.",
  overflow: "Context window filled up. Compacting the session and retrying your message.",
  manual: "Summarizing this session and starting a fresh context window.",
};

const PROVIDER_DETAIL = "Compressing conversation history in place before continuing this turn.";

const runningCompactionActivity = (turns: ReadonlyArray<ThreadTurn>) => {
  for (let index = turns.length - 1; index >= 0; index -= 1) {
    const turn = turns[index];
    if (turn?.status !== "running") continue;
    const active = turn.activities.findLast(
      (activity) => activity.kind === "compaction" && activity.status === "running",
    );
    if (active !== undefined) return active;
  }
  return undefined;
};

export const resolveCompactingNotice = (input: {
  readonly live: ThreadLive | undefined;
  readonly turns: ReadonlyArray<ThreadTurn>;
  readonly manualCompacting?: boolean;
}): CompactingNotice | null => {
  const { live, turns, manualCompacting = false } = input;
  if (live?.activity.kind === "compacting") {
    return {
      title: compactingStagePhrase(live.activity.stage),
      detail: REASON_DETAIL[live.activity.reason],
      since: live.activity.since,
      source: "rollover",
    };
  }
  const activeStep = runningCompactionActivity(turns);
  if (activeStep !== undefined) {
    return {
      title: activeStep.activeLabel || "Compacting context",
      detail: PROVIDER_DETAIL,
      since: activeStep.startedAt,
      source: "provider",
    };
  }
  if (live?.activity.kind === "tool" && live.activity.activityKind === "compaction") {
    return {
      title: live.activity.phrase || "Compacting context",
      detail: PROVIDER_DETAIL,
      since: live.activity.since,
      source: "provider",
    };
  }
  if (manualCompacting) {
    return {
      title: "Compacting context",
      detail: REASON_DETAIL.manual,
      since: null,
      source: "rollover",
    };
  }
  return null;
};

export function CompactingBanner({ notice }: { readonly notice: CompactingNotice | null }) {
  if (notice === null) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-compacting-banner={notice.source}
      className="mb-2 flex items-center gap-2.5 rounded-card border border-edge bg-panel px-3 py-2 shadow-xs"
    >
      <span
        aria-hidden
        className="flex size-7 shrink-0 items-center justify-center rounded-control bg-fg/6 text-fg-secondary"
      >
        <Icon icon={MinimizeIcon} className="size-3.5" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-label font-medium text-fg">
          <DotSpinner variant="working" label="Compacting" className="size-3 text-fg-secondary" />
          <Shimmer active>{notice.title}</Shimmer>
        </div>
        <p className="mt-0.5 text-meta text-fg-muted">{notice.detail}</p>
      </div>
      {notice.since !== null && (
        <LiveElapsed
          since={notice.since}
          className="shrink-0 text-meta text-fg-muted tabular-nums"
        />
      )}
    </div>
  );
}
