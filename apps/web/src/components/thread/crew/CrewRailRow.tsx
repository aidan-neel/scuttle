import { isActiveDelegationStatus } from "@scuttle/contracts";
import { AnimatePresence } from "motion/react";
import { useId } from "react";
import { STATUS_TONE, workerMood, workerStatus } from "@/components/agents/crewStatus.ts";
import { WorkerFace } from "@/components/agents/WorkerFace.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { useLiveNow } from "@/lib/liveClock.ts";
import {
  elapsedSince,
  formatLiveElapsed,
  type Presence,
  resolveWorkerPresence,
} from "@/lib/livePresence.ts";
import { useThreadLive } from "@/lib/liveStore.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkerLink } from "../workerLink.ts";
import { liveOutputOf, OutputPeek } from "./OutputPeek.tsx";
import { handFocusOn } from "./railFocus.ts";
import type { CrewMember } from "./useCrew.ts";
import { WorkerMachine } from "./WorkerMachine.tsx";

const RAIL = "[data-crew-rail]";

const PHRASE_TONE: Record<Presence["tone"], string> = {
  default: "text-fg-secondary",
  input: "text-attention",
  danger: "text-danger",
};

function WorkedFor({ member }: { readonly member: CrewMember }) {
  const working = isActiveDelegationStatus(member.status);
  const now = useLiveNow(working);
  if (!working && member.completedAt === undefined) return null;

  const end = member.completedAt === undefined ? now : Date.parse(member.completedAt);
  return (
    <span data-worker-clock="" className="shrink-0 tabular-nums">
      {formatLiveElapsed(elapsedSince(member.createdAt, end))}
    </span>
  );
}

/** What the worker is on right now, its last output, and the way into its thread. */
function WorkerActivity({
  member,
  statusText,
}: {
  readonly member: CrewMember;
  readonly statusText: string;
}) {
  const live = useThreadLive(member.childThreadId);
  const link = useWorkerLink({ threadId: member.childThreadId, remote: member.remote });
  const presence = resolveWorkerPresence(live, member);
  const output = liveOutputOf(live);

  return (
    <div className="flex flex-col gap-1.5 pt-0.5 pr-2 pb-3 pl-11 text-label text-fg-muted">
      {presence.phrase !== statusText && (
        <p className={cn("line-clamp-3", PHRASE_TONE[presence.tone])}>{presence.phrase}</p>
      )}
      {output !== undefined && output.tail.length > 0 && <OutputPeek output={output} />}
      <div className="flex min-w-0 items-center gap-3">
        <a
          href={link.href}
          tabIndex={0}
          onClick={link.open}
          className="shrink-0 cursor-pointer rounded-chip font-medium text-fg outline-none transition-colors duration-(--dur-hover) hover:text-fg-secondary focus-visible:shadow-focus"
        >
          Open thread
        </a>
        {member.branch !== undefined && (
          <span title={member.branch} className="min-w-0 truncate">
            {member.branch}
          </span>
        )}
        <WorkerMachine remote={member.remote} />
      </div>
    </div>
  );
}

export function CrewRailRow({
  member,
  open,
  onToggle,
}: {
  readonly member: CrewMember;
  readonly open: boolean;
  readonly onToggle: () => void;
}) {
  const activityId = useId();
  const live = useThreadLive(member.childThreadId);
  const working = isActiveDelegationStatus(member.status);
  const status = workerStatus(member, member.approval?.approval);

  return (
    <HeightReveal
      as="li"
      layout="position"
      onLeave={(li) => {
        const rail = li.closest(RAIL);
        if (rail !== null && li.contains(document.activeElement)) handFocusOn(li, rail);
      }}
      className="overflow-clip [overflow-clip-margin:0.25rem]"
    >
      <button
        type="button"
        tabIndex={0}
        aria-expanded={open}
        aria-controls={activityId}
        onClick={onToggle}
        className="flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-row px-2 py-2 text-left outline-none transition-colors duration-(--dur-hover) hover:bg-(--wash) focus-visible:shadow-focus"
      >
        <WorkerFace
          look={member.look}
          size="md"
          mood={workerMood(member, member.approval !== undefined, live)}
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-baseline gap-3 text-body">
            <span
              className={cn(
                "min-w-0 flex-1",
                member.approval === undefined ? "truncate" : "wrap-anywhere",
                working ? "text-fg" : "text-fg-muted",
              )}
            >
              {member.brief}
            </span>
            <span className={cn("shrink-0 text-label", STATUS_TONE[status.tone])}>
              {status.text}
            </span>
          </span>
          <span className="flex min-w-0 items-baseline gap-3 text-label text-fg-muted">
            <span className="min-w-0 flex-1 truncate">
              {member.isBot ? `${member.name} on ${member.model}` : member.model}
            </span>
            <WorkedFor member={member} />
          </span>
        </span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <HeightReveal key="activity" id={activityId}>
            <WorkerActivity member={member} statusText={status.text} />
          </HeightReveal>
        )}
      </AnimatePresence>
    </HeightReveal>
  );
}
