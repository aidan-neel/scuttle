import type { CompactionReason, ThreadLive, ThreadTurn } from "@scuttle/contracts";
import { createContext } from "react";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { RollingText } from "@/components/ui/RollingText.tsx";
import { Shimmer } from "@/components/ui/Shimmer.tsx";
import { useLiveNow } from "@/lib/liveClock.ts";
import { elapsedSince, formatLiveElapsed } from "@/lib/livePresence.ts";
import { Tooltip } from "@/components/ui/Tooltip.tsx";

export interface CompactingNotice {
  readonly detail: string;
  readonly since: string | null;
  readonly source: "rollover" | "provider";
}

/** What the conversation compacts now, for the running turn's work row, which gives way to it. */
export const CompactingNoticeContext = createContext<CompactingNotice | null>(null);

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

function CompactingClock({ since }: { readonly since: string }) {
  const now = useLiveNow(true);
  return (
    <>
      {" · "}
      <RollingText text={formatLiveElapsed(elapsedSince(since, now))} live />
    </>
  );
}

/** The one sign that a conversation compacts. Its clock is hidden from the announcement it makes. */
export function CompactingRow({ notice }: { readonly notice: CompactingNotice }) {
  return (
    <Tooltip content={notice.detail}>
      <div
        role="status"
        aria-live="polite"
        tabIndex={0}
        data-compacting-banner={notice.source}
        className="mx-auto flex h-7 w-fit items-center rounded-chip text-[0.8125rem] leading-[1.125rem] font-medium text-fg-secondary outline-none focus-visible:shadow-focus"
      >
        <span className="sr-only">Compacting context</span>
        <span aria-hidden className="inline-flex items-center gap-1.5">
          <DotSpinner variant="working" label="" className="size-3" />
          <Shimmer active>
            <span>
              Compacting context
              {notice.since !== null && <CompactingClock since={notice.since} />}
            </span>
          </Shimmer>
        </span>
      </div>
    </Tooltip>
  );
}
