import { X as XIcon } from "@mynaui/icons-react";
import type { Thread } from "@scuttle/contracts";
import { botAvatarFor, deriveBotAvatar } from "@scuttle/shared/botAvatar";
import { AnimatePresence } from "motion/react";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { isMemberActive } from "@/lib/livePresence.ts";
import { useLiveState, useThreadLive } from "@/lib/liveStore.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { CrewRailRow } from "./CrewRailRow.tsx";
import { CrewRailSummary } from "./CrewRailSummary.tsx";
import { CrewTape, type TapeActor } from "./CrewTape.tsx";
import { useCloseCrewRail } from "./railFocus.ts";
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
  const close = useCloseCrewRail();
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
    <aside
      aria-label="Live crew"
      data-crew-rail=""
      className={cn("flex min-h-0 w-[23.5rem] max-w-full shrink-0 flex-col", className)}
    >
      <div className="desktop-drag flex h-12 shrink-0 items-center gap-3 pr-2 pl-4 md:pr-[max(0.5rem,var(--desktop-controls-inset))]">
        <h2 className="text-body font-medium text-fg">Crew</h2>
        <CrewRailSummary members={crew.members} scope={crew.scope} />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Close live crew rail"
          onClick={close}
          className="desktop-no-drag text-fg-muted hover:text-fg"
        >
          <Icon icon={XIcon} />
        </Button>
      </div>
      {crew.members.length === 0 ? (
        <EmptyCrew leadName={leadName} />
      ) : (
        <>
          <Roster members={crew.members} />
          <LiveCrewTape actors={actors} />
        </>
      )}
    </aside>
  );
}
