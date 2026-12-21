import { RailCard } from "./RailCard.tsx";
import type { Thread } from "@scuttle/contracts";
import { LeadIdentityContext } from "@/components/agents/leadIdentity.ts";
import { useNavigate } from "@tanstack/react-router";
import { AnimatePresence } from "motion/react";
import { use, useState } from "react";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { isMemberActive, resolveLeadPresence, resolveWorkerPresence } from "@/lib/livePresence.ts";
import { useLiveState, useThreadLive } from "@/lib/liveStore.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { threadLocation } from "@/lib/workspaceScope.ts";
import { RailRow } from "./CrewRailRow.tsx";
import { CrewRailSummary } from "./CrewRailSummary.tsx";
import { liveOutputOf, OutputPeek } from "./CrewWorkerRow.tsx";
import { CrewTape, type TapeActor } from "./CrewTape.tsx";
import { type CrewMember, useCrew } from "./useCrew.ts";
import { handFocusOn } from "./railFocus.ts";

const RAIL = "[data-crew-rail]";

function WorkerNode({
  member,
  selected,
  onSelect,
}: {
  readonly member: CrewMember;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  const navigate = useNavigate();
  const lead = use(LeadIdentityContext);
  const live = useThreadLive(member.childThreadId);
  const presence = resolveWorkerPresence(live, member);
  const output = liveOutputOf(live);

  return (
    <HeightReveal
      as="li"
      layout="position"
      onLeave={(li) => {
        const rail = li.closest(RAIL);
        if (rail !== null && li.contains(document.activeElement)) handFocusOn(li, rail);
      }}
      className="overflow-clip pb-0.5 [overflow-clip-margin:0.25rem]"
    >
      <RailRow
        name={member.name}
        remote={member.remote}
        avatar={lead ? member.avatar : null}
        presence={presence}
        branch={member.branch}
        runtime={member.runtime}
        selected={selected}
        done={member.status === "completed"}
        onSelect={onSelect}
        onOpen={() =>
          void navigate(threadLocation(member.remote?.threadId ?? member.childThreadId))
        }
      />
      <AnimatePresence initial={false}>
        {selected && output !== undefined && output.tail.length > 0 && (
          <HeightReveal key="peek" className="overflow-hidden">
            <OutputPeek output={output} className={lead ? "mt-1 mb-1.5 ml-9" : "mt-1 mb-1.5"} />
          </HeightReveal>
        )}
      </AnimatePresence>
    </HeightReveal>
  );
}

function LiveCrewTape({ actors }: { readonly actors: ReadonlyMap<string, TapeActor> }) {
  const { tape, byThread } = useLiveState();

  return <CrewTape tape={tape} byThread={byThread} actors={actors} />;
}

export function CrewRail({
  thread,
  className,
}: {
  readonly thread: Thread;
  readonly className?: string;
}) {
  const navigate = useNavigate();
  const lead = useWorkspaceSelector((s) =>
    s.agents.find((agent) => agent.primaryThreadId === thread.id),
  );
  const live = useThreadLive(thread.id);
  const crew = useCrew(thread.id, live?.roundStartedAt, "last-round");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const leadName = lead?.name ?? "Lead";
  const leadAvatar = use(LeadIdentityContext)?.avatar ?? null;
  const presence = resolveLeadPresence(live, crew.scope === "live" ? crew.members : []);
  const selected =
    crew.members.find((member) => member.childThreadId === selectedId) ??
    crew.members.find(isMemberActive);
  const actors = new Map<string, TapeActor>([
    [thread.id, { name: leadName, avatar: leadAvatar, isLead: true }],
    ...crew.members.map(
      (member) =>
        [
          member.childThreadId,
          { name: member.name, avatar: leadAvatar ? member.avatar : null, isLead: false },
        ] as const,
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
      <div
        data-crew-roster=""
        className="scrollbar-none scroll-fade-y max-h-[55%] shrink-0 overflow-y-auto px-2 pb-3 [mask-repeat:no-repeat] [mask-size:100%_calc(100%-0.75rem)]"
      >
        <RailRow
          name={leadName}
          avatar={leadAvatar}
          presence={presence}
          branch={thread.branch}
          runtime={thread.runtime}
          selected={false}
          done={false}
          onOpen={() =>
            void (lead === undefined
              ? navigate(threadLocation(thread.id))
              : navigate({ to: "/bots/$agentId", params: { agentId: lead.id } }))
          }
        />
        <ul
          aria-label="Workers"
          aria-hidden={crew.members.length === 0 || undefined}
          className="ml-[1.375rem] flex flex-col border-l border-line pl-2"
        >
          <AnimatePresence initial={false}>
            {crew.members.map((member) => (
              <WorkerNode
                key={member.delegationId}
                member={member}
                selected={member.childThreadId === selected?.childThreadId}
                onSelect={() => setSelectedId(member.childThreadId)}
              />
            ))}
          </AnimatePresence>
        </ul>
      </div>
      <div className="mx-4 h-px shrink-0 bg-line" />
      <LiveCrewTape actors={actors} />
    </RailCard>
  );
}
