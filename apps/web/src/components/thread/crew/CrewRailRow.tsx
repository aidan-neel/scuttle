import { isActiveDelegationStatus } from "@scuttle/contracts";
import { workerRing, workerStatus } from "@/components/agents/crewStatus.ts";
import { shortPhrase } from "@/components/ui/CodePill.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { StatusRing } from "@/components/ui/StatusRing.tsx";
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
import { handFocusOn } from "./railFocus.ts";
import type { CrewMember } from "./useCrew.ts";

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
    <span data-worker-clock="" className="shrink-0 text-label text-fg-muted tabular-nums">
      {formatLiveElapsed(elapsedSince(member.createdAt, end))}
    </span>
  );
}

const setupOf = ({ isBot, name, model, branch, remote }: CrewMember): string =>
  [isBot ? name : null, model, branch, remote?.environment.name]
    .filter((part) => part != null)
    .join(" · ");

/** What the worker is on now, or why it stopped. A finished worker's ring says it all. */
function WorkerLine({ member }: { readonly member: CrewMember }) {
  const live = useThreadLive(member.childThreadId);
  const presence = resolveWorkerPresence(live, member);
  const status = workerStatus(member, member.approval?.approval);
  const working = isActiveDelegationStatus(member.status);
  if (member.approval !== undefined) {
    return <span className="text-label wrap-anywhere text-attention">{status.text}</span>;
  }
  if (!working && status.tone === "quiet") return null;

  return (
    <span
      data-worker-line=""
      title={presence.phrase}
      className={cn("truncate text-label", PHRASE_TONE[presence.tone])}
    >
      {shortPhrase(presence.phrase)}
    </span>
  );
}

export function CrewRailRow({ member }: { readonly member: CrewMember }) {
  const link = useWorkerLink({ threadId: member.childThreadId, remote: member.remote });
  const working = isActiveDelegationStatus(member.status);
  const setup = setupOf(member);
  const unreachable = member.remote?.sync.kind === "stale" ? member.remote.sync.message : undefined;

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
      <a
        href={link.href}
        tabIndex={0}
        onClick={link.open}
        className="flex min-w-0 cursor-pointer gap-3 rounded-xl p-3 outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-(--wash) focus-visible:shadow-focus"
      >
        <span className="grid h-5 shrink-0 place-items-center">
          <StatusRing status={workerRing(member, member.approval !== undefined)} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-baseline gap-3">
            <span
              className={cn(
                "min-w-0 flex-1 text-body leading-5 font-medium",
                member.approval === undefined ? "truncate" : "wrap-anywhere",
                working ? "text-fg" : "text-fg-secondary",
              )}
            >
              {member.brief}
            </span>
            <WorkedFor member={member} />
          </span>
          <span title={setup} className="truncate text-label text-fg-muted">
            {setup}
          </span>
          {unreachable !== undefined && (
            <span title={unreachable} className="text-label text-fg-muted">
              Unreachable
            </span>
          )}
          <WorkerLine member={member} />
        </span>
      </a>
    </HeightReveal>
  );
}
