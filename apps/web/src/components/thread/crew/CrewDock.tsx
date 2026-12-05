import {
  ChevronDown as ChevronDownIcon,
  PanelRight as PanelRightIcon,
  QuestionCircle as QuestionCircleIcon,
} from "@mynaui/icons-react";
import type { BotAvatar } from "@scuttle/shared/botAvatar";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { COMPOSER_SHELF } from "@/components/home/ComposerBottomBar.tsx";
import { queuedTrayMotion } from "@/components/home/QueuedTurnsTray.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { setCrewRailOpen, useCrewRailOpen } from "@/lib/crewRail.ts";
import {
  countCrew,
  crewSummary,
  type Presence,
  resolveLeadPresence,
  SETTLED_LINGER_MS,
} from "@/lib/livePresence.ts";
import { useThreadLive } from "@/lib/liveStore.ts";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { cn } from "@/lib/utils.ts";
import { CrewApprovalList } from "../CrewApprovalsPanel.tsx";
import { WaitingLine } from "../WaitingLine.tsx";
import type { WaitingOn } from "../waitingOn.ts";
import { CrewWorkerRow, presenceMood } from "./CrewWorkerRow.tsx";
import { LiveElapsed, PresenceLine } from "./PresenceLine.tsx";
import { type CrewMember, useCrew } from "./useCrew.ts";

const STACK_MAX = 4;

/**
 * True for a short while after a turn finishes in view, so it says "Done" before the dock folds.
 * A thread opened already finished never lingers, so opening it cannot shift the transcript.
 */
function useLinger(threadId: string, since: string | null): boolean {
  const [shown, setShown] = useState<string | null>(null);
  const [opened, setOpened] = useState({ threadId, since });
  if (opened.threadId !== threadId) setOpened({ threadId, since });
  const watched = opened.threadId === threadId && since !== opened.since;
  useEffect(() => {
    if (since === null || !watched) return;
    const left = SETTLED_LINGER_MS - (Date.now() - Date.parse(since));
    if (left <= 0) return;
    setShown(since);
    const timer = setTimeout(() => setShown(null), left);
    return () => clearTimeout(timer);
  }, [since, watched]);
  return since !== null && shown === since;
}

function AvatarStack({ members }: { readonly members: ReadonlyArray<CrewMember> }) {
  return (
    <span aria-hidden className="flex shrink-0 items-center">
      {members.slice(0, STACK_MAX).map((member, index) => (
        <span
          key={member.delegationId}
          className={cn("rounded-full", index > 0 && "-ml-1")}
          style={{ zIndex: STACK_MAX - index }}
        >
          <BotIdenticon avatar={member.avatar} seed={member.avatarSeed} size="sm" still />
        </span>
      ))}
    </span>
  );
}

export function RailToggle({ className }: { readonly className?: string }) {
  const open = useCrewRailOpen();
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={open ? "Hide live crew rail" : "Show live crew rail"}
      aria-pressed={open}
      title={open ? "Hide live crew rail" : "Show live crew rail"}
      onClick={() => setCrewRailOpen(!open)}
      className={cn("shrink-0 text-fg-muted hover:text-fg aria-pressed:text-fg", className)}
    >
      <Icon icon={PanelRightIcon} />
    </Button>
  );
}

interface CrewDockProps {
  readonly threadId: string;
  readonly returnFocusId: string;
  readonly waiting: WaitingOn | null;
  readonly onStopWorkers: () => void;
  readonly leadAvatar?: { readonly avatar: BotAvatar; readonly seed: string } | undefined;
}

function LeadLeading({
  presence,
  leadAvatar,
}: {
  readonly presence: Presence;
  readonly leadAvatar: CrewDockProps["leadAvatar"];
}) {
  if (leadAvatar === undefined) return null;
  return (
    <BotIdenticon
      avatar={leadAvatar.avatar}
      seed={leadAvatar.seed}
      size="sm"
      mood={presenceMood(presence)}
    />
  );
}

export function CrewDock({
  threadId,
  returnFocusId,
  waiting,
  onStopWorkers,
  leadAvatar,
}: CrewDockProps) {
  const navigate = useNavigate();
  const live = useThreadLive(threadId);
  const crew = useCrew(threadId, live?.roundStartedAt);
  const [expanded, setExpanded] = useState(true);
  const still = useReducedMotion() === true || isSoftwareRenderer();
  const presence = resolveLeadPresence(live, crew.members);
  const settledSince =
    presence?.kind === "settled" && live?.activity.kind === "settled" ? live.activity.since : null;
  const lingering = useLinger(threadId, settledSince);
  const asking = crew.members.filter((member) => member.ask !== undefined);
  const waitingShown = waiting !== null;
  const headline = presence?.kind === "workers" ? null : presence;
  const shown =
    waitingShown ||
    (presence !== null &&
      (presence.kind !== "settled" || lingering || asking.length > 0 || crew.otherAsks.length > 0));
  const counts = countCrew(crew.members);
  const inspect = () => setCrewRailOpen(true);

  return (
    <AnimatePresence initial={false}>
      {shown && (
        <motion.section
          key="crew-dock"
          aria-label="Crew status"
          data-crew-dock=""
          {...queuedTrayMotion(still)}
          className={cn(
            "@container/dock -mb-px origin-bottom overflow-hidden rounded-t-[0.625rem]",
            COMPOSER_SHELF,
          )}
        >
          {!waitingShown && headline !== null && (
            <p role="status" className="sr-only">
              {headline.phrase}
            </p>
          )}
          <div className="flex min-h-[2.375rem] items-center gap-2 py-1 pr-1.5 pl-3">
            {waitingShown ? (
              <WaitingLine
                waiting={waiting}
                onStop={onStopWorkers}
                className="min-w-0 flex-1 truncate text-left"
                elapsed={
                  presence?.since != null && (
                    <>
                      <span aria-hidden>{" · "}</span>
                      <LiveElapsed since={presence.since} />
                    </>
                  )
                }
              />
            ) : headline === null ? (
              <span className="flex-1" />
            ) : (
              <PresenceLine
                presence={headline}
                threadId={threadId}
                leading={<LeadLeading presence={headline} leadAvatar={leadAvatar} />}
                onInspect={inspect}
                className="flex-1"
              />
            )}
            {asking.length > 0 && !expanded && (
              <span className="flex shrink-0 items-center gap-1 text-label text-input">
                <Icon icon={QuestionCircleIcon} className="size-[0.9375rem]" />
                {asking[0]?.name} needs you
              </span>
            )}
            {crew.members.length > 0 && (
              <button
                type="button"
                aria-expanded={expanded}
                aria-label={`${crewSummary(counts)}. ${expanded ? "Collapse" : "Expand"} crew`}
                onClick={() => setExpanded((open) => !open)}
                className="flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-chip px-1.5 text-label text-fg-muted outline-none hover:bg-(--wash) hover:text-fg-secondary focus-visible:shadow-focus"
              >
                <AvatarStack members={crew.members} />
                <span className="@max-sm/dock:sr-only">{crewSummary(counts)}</span>
                <Icon
                  icon={ChevronDownIcon}
                  className={cn(
                    "size-[0.9375rem] transition-transform duration-(--dur-hover) motion-reduce:transition-none",
                    !expanded && "-rotate-90",
                  )}
                />
              </button>
            )}
            <RailToggle />
          </div>
          {expanded && crew.members.length > 0 && (
            <ul
              aria-label="Workers"
              className="flex max-h-[min(26rem,45vh)] flex-col overflow-y-auto px-1 pb-1"
            >
              {crew.members.map((member) => (
                <CrewWorkerRow
                  key={member.delegationId}
                  member={member}
                  returnFocusId={returnFocusId}
                  onRespond={(approvalId, input) => crew.respond(member, approvalId, input)}
                />
              ))}
            </ul>
          )}
          {crew.otherAsks.length > 0 && (
            <div className="px-2 pb-2">
              <CrewApprovalList
                approvals={crew.otherAsks}
                returnFocusId={returnFocusId}
                onRespond={crew.respondOther}
                onOpenWorker={(childThreadId) =>
                  void navigate({ to: "/threads/$threadId", params: { threadId: childThreadId } })
                }
              />
            </div>
          )}
        </motion.section>
      )}
    </AnimatePresence>
  );
}
