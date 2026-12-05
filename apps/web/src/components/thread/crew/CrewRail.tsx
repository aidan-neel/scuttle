import { GitBranch as GitBranchIcon, X as XIcon } from "@mynaui/icons-react";
import type { Thread } from "@scuttle/contracts";
import { type BotAvatar, deriveBotAvatar, botAvatarFor } from "@scuttle/shared/botAvatar";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { setCrewRailOpen } from "@/lib/crewRail.ts";
import {
  countCrew,
  crewSummary,
  isMemberActive,
  type Presence,
  resolveLeadPresence,
  resolveWorkerPresence,
} from "@/lib/livePresence.ts";
import { useLiveState, useThreadLive } from "@/lib/liveStore.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { liveOutputOf, OutputPeek, presenceMood } from "./CrewWorkerRow.tsx";
import { CrewTape, type TapeActor } from "./CrewTape.tsx";
import { LiveElapsed } from "./PresenceLine.tsx";
import { type CrewMember, useCrew } from "./useCrew.ts";

const TONE = { default: "text-fg-secondary", input: "text-input", danger: "text-danger" } as const;

function Location({
  branch,
  runtime,
}: {
  readonly branch: string | undefined;
  readonly runtime: string | undefined;
}) {
  if (branch === undefined) return null;
  return (
    <p className="flex min-w-0 items-center gap-1 font-mono text-[0.75rem] text-fg-muted">
      <Icon icon={GitBranchIcon} className="size-3 shrink-0" />
      <span className="truncate">{branch}</span>
      {runtime !== undefined && (
        <span className="shrink-0 font-sans">
          · {runtime === "worktree" ? "Worktree" : "Local"}
        </span>
      )}
    </p>
  );
}

function RailRow({
  name,
  avatar,
  seed,
  presence,
  branch,
  runtime,
  selected,
  done,
  onSelect,
  onOpen,
}: {
  readonly name: string;
  readonly avatar: BotAvatar;
  readonly seed: string;
  readonly presence: Presence | null;
  readonly branch?: string | undefined;
  readonly runtime?: string | undefined;
  readonly selected: boolean;
  readonly done: boolean;
  readonly onSelect?: (() => void) | undefined;
  readonly onOpen: () => void;
}) {
  return (
    <div
      data-selected={selected ? "" : undefined}
      className={cn("flex min-w-0 gap-2.5 rounded-row px-2 py-1.5", selected && "bg-fg/6")}
    >
      <BotIdenticon
        avatar={avatar}
        seed={seed}
        size="md"
        mood={presence === null ? "idle" : presenceMood(presence)}
        still
        className="mt-0.5"
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpen}
            className="min-w-0 flex-1 cursor-pointer truncate rounded-chip text-left text-label font-semibold text-fg outline-none hover:underline focus-visible:shadow-focus"
          >
            {name}
          </button>
          {done ? (
            <span className="shrink-0 text-meta text-success">Done</span>
          ) : (
            presence?.since != null && (
              <LiveElapsed since={presence.since} className="shrink-0 text-meta text-fg-muted" />
            )
          )}
        </div>
        {presence !== null &&
          (onSelect === undefined ? (
            <p className={cn("truncate text-label", TONE[presence.tone])}>{presence.phrase}</p>
          ) : (
            <button
              type="button"
              aria-pressed={selected}
              title="Show latest output"
              onClick={onSelect}
              className={cn(
                "cursor-pointer truncate rounded-chip text-left text-label outline-none hover:text-fg focus-visible:shadow-focus",
                TONE[presence.tone],
              )}
            >
              {presence.phrase}
            </button>
          ))}
        <Location branch={branch} runtime={runtime} />
      </div>
    </div>
  );
}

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

  return (
    <li>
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
      {selected && output !== undefined && output.tail.length > 0 && (
        <OutputPeek output={output} className="mt-1 mb-1.5 ml-9" />
      )}
    </li>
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
  const lead = useWorkspaceSelector((s) =>
    s.agents.find((agent) => agent.primaryThreadId === thread.id),
  );
  const live = useThreadLive(thread.id);
  const crew = useCrew(thread.id, live?.roundStartedAt);
  const { tape } = useLiveState();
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
      <header className="flex h-11 shrink-0 items-center gap-2 pr-2 pl-4">
        <h2 className="text-body font-semibold text-fg">Crew</h2>
        <span className="min-w-0 flex-1 truncate text-label text-fg-muted">
          {crewSummary(countCrew(crew.members)) || "No workers yet"}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Close live crew rail"
          onClick={() => setCrewRailOpen(false)}
          className="text-fg-muted hover:text-fg"
        >
          <Icon icon={XIcon} />
        </Button>
      </header>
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
        {crew.members.length > 0 && (
          <ul
            aria-label="Workers"
            className="ml-[1.375rem] flex flex-col gap-0.5 border-l border-line pl-2"
          >
            {crew.members.map((member) => (
              <WorkerNode
                key={member.delegationId}
                member={member}
                selected={member.childThreadId === selected?.childThreadId}
                onSelect={() => setSelectedId(member.childThreadId)}
              />
            ))}
          </ul>
        )}
      </div>
      <div className="mx-4 h-px shrink-0 bg-line" />
      <CrewTape tape={tape} actors={actors} />
    </aside>
  );
}
