import { ChevronRight as ChevronRightIcon } from "@mynaui/icons-react";
import type { ReactNode } from "react";
import { AvatarStack } from "@/components/thread/crew/AvatarStack.tsx";
import { LiveElapsed, PresenceLine } from "@/components/thread/crew/PresenceLine.tsx";
import type { Crew, CrewMember } from "@/components/thread/crew/useCrew.ts";
import { CrewApprovalList } from "@/components/thread/CrewApprovalsPanel.tsx";
import { WaitingLine } from "@/components/thread/WaitingLine.tsx";
import type { WaitingOn } from "@/components/thread/waitingOn.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { setCrewRailOpen } from "@/lib/crewRail.ts";
import { isMemberActive, type Presence } from "@/lib/livePresence.ts";
import { CrewAskCard } from "./CrewAskCard.tsx";

function CrewWorkersLine({
  active,
  asking,
}: {
  readonly active: ReadonlyArray<CrewMember>;
  readonly asking: CrewMember | undefined;
}) {
  const first = active[0];
  if (first === undefined) return null;
  const since = active.map((member) => member.createdAt).toSorted()[0] ?? first.createdAt;
  const who = active.length === 1 ? first.name : `${active.length} workers`;

  return (
    <button
      type="button"
      data-crew-workers=""
      onClick={() => setCrewRailOpen(true)}
      className="ml-9 flex h-7 w-fit max-w-[calc(100%-2.25rem)] cursor-pointer items-center gap-2 rounded-chip text-label text-fg-muted outline-none transition-colors duration-(--dur-hover) hover:text-fg-secondary focus-visible:shadow-focus"
    >
      <AvatarStack faces={active.map((member) => ({ ...member, id: member.delegationId }))} />
      <span className="min-w-0 truncate">
        <span className="font-medium text-fg-secondary">{who}</span> working
        {asking !== undefined && (
          <>
            <span className="text-fg-faint">{" · "}</span>
            <span className="text-warning">{asking.name} needs you</span>
          </>
        )}
        <span className="text-fg-faint">
          {" · "}
          <LiveElapsed since={since} />
        </span>
      </span>
      <Icon icon={ChevronRightIcon} className="size-3.5 shrink-0" />
    </button>
  );
}

/** The Lead's own activity, worth a line of its own; waiting on workers has its own line. */
export const leadActivity = (presence: Presence | null): Presence | null =>
  presence === null || presence.kind === "settled" || presence.kind === "workers" ? null : presence;

interface BotLiveTailProps {
  readonly threadId: string;
  readonly crew: Crew;
  readonly presence: Presence | null;
  readonly waiting: WaitingOn | null;
  readonly returnFocusId: string;
  readonly leadAvatar: ReactNode;
  readonly onStopWorkers: () => void;
  readonly onOpenWorker: (childThreadId: string) => void;
}

export function BotLiveTail({
  threadId,
  crew,
  presence,
  waiting,
  returnFocusId,
  leadAvatar,
  onStopWorkers,
  onOpenWorker,
}: BotLiveTailProps) {
  const active = crew.members.filter(isMemberActive);
  const asking = crew.members.filter((member) => member.approval !== undefined);
  const activity = leadActivity(presence);
  const since = presence?.since ?? null;
  const empty =
    waiting === null &&
    activity === null &&
    active.length === 0 &&
    asking.length === 0 &&
    crew.otherAsks.length === 0;
  if (empty) return null;

  return (
    <div data-bot-tail="" data-approval-scope={returnFocusId} className="mt-8 flex flex-col gap-3">
      {asking.map((member) => (
        <div key={member.delegationId} className="pl-9">
          <CrewAskCard
            member={member}
            returnFocusId={returnFocusId}
            onRespond={(approvalId, input) => crew.respond(member, approvalId, input)}
          />
        </div>
      ))}
      {crew.otherAsks.length > 0 && (
        <div className="pl-9">
          <CrewApprovalList
            approvals={crew.otherAsks}
            returnFocusId={returnFocusId}
            onRespond={crew.respondOther}
            onOpenWorker={onOpenWorker}
          />
        </div>
      )}
      {waiting === null && activity !== null && (
        <PresenceLine
          presence={activity}
          threadId={threadId}
          leading={<span className="shrink-0">{leadAvatar}</span>}
          onInspect={() => setCrewRailOpen(true)}
          className="gap-3"
        />
      )}
      {waiting !== null && (
        <div className="flex min-w-0 items-center gap-3">
          <span className="shrink-0">{leadAvatar}</span>
          <WaitingLine
            waiting={waiting}
            returnFocusId={returnFocusId}
            onStop={onStopWorkers}
            className="min-w-0 flex-1 truncate text-left"
            elapsed={
              since !== null && (
                <>
                  <span aria-hidden className="text-fg-faint">
                    {" · "}
                  </span>
                  <LiveElapsed since={since} className="text-fg-faint" />
                </>
              )
            }
          />
        </div>
      )}
      <CrewWorkersLine active={active} asking={asking[0]} />
    </div>
  );
}
