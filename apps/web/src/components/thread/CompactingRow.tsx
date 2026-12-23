import type { CompactionReason, ThreadLive, ThreadTurn } from "@scuttle/contracts";
import { LiveElapsed } from "@/components/thread/crew/PresenceLine.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";

import { Tooltip } from "@/components/ui/Tooltip.tsx";

export interface CompactingNotice {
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
      detail: REASON_DETAIL[live.activity.reason],
      since: live.activity.since,
      source: "rollover",
    };
  }
  const activeStep = runningCompactionActivity(turns);
  if (activeStep !== undefined) {
    return {
      detail: PROVIDER_DETAIL,
      since: activeStep.startedAt,
      source: "provider",
    };
  }
  if (live?.activity.kind === "tool" && live.activity.activityKind === "compaction") {
    return {
      detail: PROVIDER_DETAIL,
      since: live.activity.since,
      source: "provider",
    };
  }
  if (manualCompacting) {
    return {
      detail: REASON_DETAIL.manual,
      since: null,
      source: "rollover",
    };
  }
  return null;
};

export function CompactingRow({ notice }: { readonly notice: CompactingNotice }) {
  return (
    <Tooltip content={notice.detail}>
      <div
        role="status"
        aria-live="polite"
        tabIndex={0}
        data-compacting-banner={notice.source}
        className="mx-auto flex h-7 w-fit items-center gap-1.5 rounded-chip text-[0.8125rem] leading-[1.125rem] font-normal text-fg-muted outline-none focus-visible:shadow-focus"
      >
        <DotSpinner variant="working" label="Compacting" className="size-3" />
        Compacting session
        {notice.since !== null && <LiveElapsed since={notice.since} />}
      </div>
    </Tooltip>
  );
}
