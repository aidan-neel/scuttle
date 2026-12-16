import { X as XIcon } from "@mynaui/icons-react";
import type { Thread } from "@scuttle/contracts";
import { deriveBotAvatar, botAvatarFor } from "@scuttle/shared/botAvatar";
import { useNavigate } from "@tanstack/react-router";
import { AnimatePresence } from "motion/react";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { isMemberActive, resolveLeadPresence, resolveWorkerPresence } from "@/lib/livePresence.ts";
import { useLiveState, useThreadLive } from "@/lib/liveStore.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { threadLocation, useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { RailRow } from "./CrewRailRow.tsx";
import { CrewRailSummary } from "./CrewRailSummary.tsx";
import { liveOutputOf, OutputPeek } from "./CrewWorkerRow.tsx";
import { CrewTape, type TapeActor } from "./CrewTape.tsx";
import { type CrewMember, useCrew } from "./useCrew.ts";
import { handFocusOn, useCloseCrewRail } from "./railFocus.ts";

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
  const target = useWorkspaceTarget();
  const environmentId = target.kind === "remote" ? target.environmentId : undefined;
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
        avatar={member.avatar}
        presence={presence}
        branch={member.branch}
        runtime={member.runtime}
        selected={selected}
        done={member.status === "completed"}
        onSelect={onSelect}
        onOpen={() =>
          void navigate(
            threadLocation(
              member.remote?.threadId ?? member.childThreadId,
              member.remote?.environment.id ?? environmentId,
            ),
          )
        }
      />
      <AnimatePresence initial={false}>
        {selected && output !== undefined && output.tail.length > 0 && (
          <HeightReveal key="peek" className="overflow-hidden">
            <OutputPeek output={output} className="mt-1 mb-1.5 ml-9" />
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
  const target = useWorkspaceTarget();
  const environmentId = target.kind === "remote" ? target.environmentId : undefined;
  const close = useCloseCrewRail();
  const lead = useWorkspaceSelector((s) =>
    s.agents.find((agent) => agent.primaryThreadId === thread.id),
  );
  const live = useThreadLive(thread.id);
  const crew = useCrew(thread.id, live?.roundStartedAt, "last-round");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const leadName = lead?.name ?? "Lead";
  const leadAvatar = lead === undefined ? deriveBotAvatar(thread.id) : botAvatarFor(lead);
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
          { name: member.name, avatar: member.avatar, isLead: false },
        ] as const,
    ),
  ]);

  return (
    <aside
      aria-label="Live crew"
      data-crew-rail=""
      className={cn("flex min-h-0 w-[22rem] max-w-full shrink-0 flex-col bg-canvas", className)}
    >
      <div className="flex h-11 shrink-0 items-center gap-2 pr-2 pl-4">
        <h2 className="text-body font-semibold text-fg">Crew</h2>
        <CrewRailSummary members={crew.members} scope={crew.scope} />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Close live crew rail"
          onClick={close}
          className="text-fg-muted hover:text-fg"
        >
          <Icon icon={XIcon} />
        </Button>
      </div>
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
            void (lead === undefined || environmentId !== undefined
              ? navigate(threadLocation(thread.id, environmentId))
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
    </aside>
  );
}
