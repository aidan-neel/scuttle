import { X as XIcon } from "@mynaui/icons-react";
import type { Thread } from "@scuttle/contracts";
import { deriveBotAvatar, botAvatarFor } from "@scuttle/shared/botAvatar";
import { useNavigate } from "@tanstack/react-router";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { heightReveal } from "@/lib/motion.ts";
import {
  countCrew,
  crewSummary,
  isMemberActive,
  resolveLeadPresence,
  resolveWorkerPresence,
} from "@/lib/livePresence.ts";
import { useLiveState, useThreadLive } from "@/lib/liveStore.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { RailRow } from "./CrewRailRow.tsx";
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
  const live = useThreadLive(member.childThreadId);
  const presence = resolveWorkerPresence(live, member);
  const output = liveOutputOf(live);
  const still = useReducedMotion() === true;
  const present = useIsPresent();
  const row = useRef<HTMLLIElement>(null);

  useLayoutEffect(() => {
    const li = row.current;
    if (li === null) return;
    const rail = li.closest(RAIL);
    if (!present && rail !== null && li.contains(document.activeElement)) handFocusOn(li, rail);
    li.inert = !present;
  }, [present]);

  return (
    <motion.li
      ref={row}
      layout="position"
      {...heightReveal}
      transition={still ? { duration: 0 } : heightReveal.transition}
      className="overflow-clip pb-0.5 [overflow-clip-margin:0.25rem]"
    >
      <RailRow
        name={member.name}
        avatar={member.avatar}
        seed={member.avatarSeed}
        presence={presence}
        branch={member.branch}
        runtime={member.runtime}
        selected={selected}
        done={member.status === "completed"}
        onSelect={onSelect}
        onOpen={() =>
          void navigate({ to: "/threads/$threadId", params: { threadId: member.childThreadId } })
        }
      />
      <AnimatePresence initial={false}>
        {selected && output !== undefined && output.tail.length > 0 && (
          <motion.div
            key="peek"
            {...heightReveal}
            transition={still ? { duration: 0 } : heightReveal.transition}
            className="overflow-hidden"
          >
            <OutputPeek output={output} className="mt-1 mb-1.5 ml-9" />
          </motion.div>
        )}
      </AnimatePresence>
    </motion.li>
  );
}

export function CrewRail({
  thread,
  className,
}: {
  readonly thread: Thread;
  readonly className?: string;
}) {
  const navigate = useNavigate();
  const close = useCloseCrewRail();
  const lead = useWorkspaceSelector((s) =>
    s.agents.find((agent) => agent.primaryThreadId === thread.id),
  );
  const live = useThreadLive(thread.id);
  const crew = useCrew(thread.id, live?.roundStartedAt);
  const { tape, byThread } = useLiveState();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const leadName = lead?.name ?? "Lead";
  const leadAvatar = lead === undefined ? deriveBotAvatar(thread.id) : botAvatarFor(lead);
  const presence = resolveLeadPresence(live, crew.members);
  const selected =
    crew.members.find((member) => member.childThreadId === selectedId) ??
    crew.members.find(isMemberActive);
  const actors = new Map<string, TapeActor>([
    [thread.id, { name: leadName, avatar: leadAvatar, seed: lead?.id ?? thread.id, isLead: true }],
    ...crew.members.map(
      (member) =>
        [
          member.childThreadId,
          { name: member.name, avatar: member.avatar, seed: member.avatarSeed, isLead: false },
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
        <span className="min-w-0 flex-1 truncate text-label text-fg-muted">
          {crewSummary(countCrew(crew.members)) || "No workers yet"}
        </span>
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
      <div className="scrollbar-none max-h-[55%] shrink-0 overflow-y-auto px-2 pb-2">
        <RailRow
          name={leadName}
          avatar={leadAvatar}
          seed={lead?.id ?? thread.id}
          presence={presence}
          branch={thread.branch}
          runtime={thread.runtime}
          selected={false}
          done={false}
          onOpen={() =>
            void (lead === undefined
              ? navigate({ to: "/threads/$threadId", params: { threadId: thread.id } })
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
      <CrewTape tape={tape} byThread={byThread} actors={actors} />
    </aside>
  );
}
