import type { Thread } from "@scuttle/contracts";
import { botAvatarFor, deriveBotAvatar } from "@scuttle/shared/botAvatar";
import { AnimatePresence } from "motion/react";
import { useState } from "react";
import { isMemberActive } from "@/lib/livePresence.ts";
import { useLiveState, useThreadLive } from "@/lib/liveStore.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { CrewRailRow } from "./CrewRailRow.tsx";
import { CrewRailSummary } from "./CrewRailSummary.tsx";
import { CrewTape, type TapeActor } from "./CrewTape.tsx";
import { RailCard } from "./RailCard.tsx";
import { type CrewMember, useCrew } from "./useCrew.ts";

function LiveCrewTape({ actors }: { readonly actors: ReadonlyMap<string, TapeActor> }) {
  const { tape, byThread } = useLiveState();

  return <CrewTape tape={tape} byThread={byThread} actors={actors} />;
}

function EmptyCrew({ leadName }: { readonly leadName: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-1 px-8 pb-16 text-center">
      <p className="text-body font-medium text-fg">No workers yet</p>
      <p className="text-label text-balance text-fg-muted">
        When {leadName} hands out work, each worker shows up here.
      </p>
    </div>
  );
}

function Roster({ members }: { readonly members: ReadonlyArray<CrewMember> }) {
  const [picked, setPicked] = useState<{ readonly threadId: string | null } | null>(null);
  const firstActive = members.find(isMemberActive)?.childThreadId ?? null;
  const openId = picked === null ? firstActive : picked.threadId;

  return (
    <div
      data-crew-roster=""
      className="scrollbar-none scroll-fade-y max-h-[60%] shrink-0 overflow-y-auto px-2 pt-0.5 pb-4 [mask-repeat:no-repeat] [mask-size:100%_calc(100%-0.75rem)]"
    >
      <ul aria-label="Workers" className="flex flex-col">
        <AnimatePresence initial={false}>
          {members.map((member) => {
            const open = member.childThreadId === openId;
            return (
              <CrewRailRow
                key={member.delegationId}
                member={member}
                open={open}
                onToggle={() => setPicked({ threadId: open ? null : member.childThreadId })}
              />
            );
          })}
        </AnimatePresence>
      </ul>
    </div>
  );
}

export function CrewRail({
  thread,
  className,
}: {
  readonly thread: Thread;
  readonly className?: string;
}) {
  const lead = useWorkspaceSelector((s) =>
    s.agents.find((agent) => agent.primaryThreadId === thread.id),
  );
  const live = useThreadLive(thread.id);
  const crew = useCrew(thread.id, live?.roundStartedAt, "last-round");
  const leadName = lead?.name ?? "Lead";
  const actors = new Map<string, TapeActor>([
    [
      thread.id,
      {
        name: leadName,
        look: {
          kind: "bot",
          avatar: lead === undefined ? deriveBotAvatar(thread.id) : botAvatarFor(lead),
        },
        isLead: true,
      },
    ],
    ...crew.members.map(
      (member) =>
        [member.childThreadId, { name: member.name, look: member.look, isLead: false }] as const,
    ),
  ]);

  return (
    <RailCard
      label="Live crew"
      closeLabel="Close live crew rail"
      className={className}
      title="Crew"
      summary={<CrewRailSummary members={crew.members} scope={crew.scope} />}
    >
      {crew.members.length === 0 ? (
        <EmptyCrew leadName={leadName} />
      ) : (
        <>
          <Roster members={crew.members} />
          <LiveCrewTape actors={actors} />
        </>
      )}
    </RailCard>
  );
}
