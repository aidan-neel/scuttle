import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { returnFocusToComposer } from "@/components/thread/approvalFocus.ts";
import {
  BOT_GUTTER_AVATAR,
  BOT_INLINE_AVATAR,
  BOT_LEAD_AVATAR_LAYOUT_ID,
} from "@/components/thread/botGutter.ts";
import { LiveElapsed, PresenceLine } from "@/components/thread/crew/PresenceLine.tsx";
import type { Crew } from "@/components/thread/crew/useCrew.ts";
import { CrewApprovalList } from "@/components/thread/CrewApprovalsPanel.tsx";
import { CrewWaitLine } from "@/components/thread/WaitingLine.tsx";
import type { WaitingOn } from "@/components/thread/waitingOn.ts";
import { isMemberActive, type Presence } from "@/lib/livePresence.ts";
import { fadeSwap, heightReveal, spring, textSwap } from "@/lib/motion.ts";
import { cn } from "@/lib/utils.ts";
import { CrewAskCard } from "./CrewAskCard.tsx";
import { CrewWorkersLine } from "./CrewWorkersLine.tsx";
import { InlineShow } from "./InlineMotion.tsx";

const ROW_GAP = "pt-1.25";
const CARD_GAP = "pt-3 pb-4.5";

function Reveal({ gap, children }: { readonly gap: string; readonly children: ReactNode }) {
  const present = useIsPresent();

  return (
    <motion.div
      data-leaving={present ? undefined : ""}
      inert={!present}
      {...heightReveal}
      className="overflow-y-clip"
    >
      <div className={gap}>{children}</div>
    </motion.div>
  );
}

function LeadLine({
  returnFocusId,
  children,
}: {
  readonly returnFocusId: string;
  readonly children: ReactNode;
}) {
  const present = useIsPresent();
  const reduced = useReducedMotion() === true;
  const holdsFocus = useRef(false);

  useLayoutEffect(() => {
    if (!present && holdsFocus.current) returnFocusToComposer(returnFocusId);
  }, [present, returnFocusId]);

  return (
    <motion.div
      data-leaving={present ? undefined : ""}
      inert={!present}
      onFocus={() => {
        holdsFocus.current = true;
      }}
      onBlur={(event) => {
        if (event.relatedTarget !== null || event.target.isConnected) holdsFocus.current = false;
      }}
      {...(reduced ? fadeSwap : textSwap)}
      className="flex min-w-0 items-center [grid-area:1/1]"
    >
      {children}
    </motion.div>
  );
}

function LeadRow({
  avatar,
  line,
  returnFocusId,
  children,
}: {
  readonly avatar: ReactNode;
  readonly line: string;
  readonly returnFocusId: string;
  readonly children: ReactNode;
}) {
  return (
    <div data-bot-lead="" className="relative flex h-7 min-w-0 items-center gap-2">
      <span className={cn(BOT_GUTTER_AVATAR, "top-1/2 -translate-y-1/2")}>
        <motion.span
          layoutId={BOT_LEAD_AVATAR_LAYOUT_ID}
          transition={spring.layout}
          className="block"
        >
          {avatar}
        </motion.span>
      </span>
      <span className={cn(BOT_INLINE_AVATAR, "shrink-0")}>{avatar}</span>
      <div className="grid min-w-0 flex-1 items-center">
        <AnimatePresence initial={false}>
          <LeadLine key={line} returnFocusId={returnFocusId}>
            {children}
          </LeadLine>
        </AnimatePresence>
      </div>
    </div>
  );
}

/** The Lead's own activity, worth a line of its own; waiting on workers has its own line. */
export const leadActivity = (presence: Presence | null): Presence | null =>
  presence === null || presence.kind === "settled" || presence.kind === "workers" ? null : presence;

const leadLine = (waiting: WaitingOn | null, activity: Presence | null) => {
  if (waiting === null) return `presence:${activity?.phrase}`;
  return waiting.asking.length > 0 ? "answering" : "waiting";
};

interface BotLiveTailProps {
  readonly threadId: string;
  readonly crew: Crew;
  readonly presence: Presence | null;
  readonly waiting: WaitingOn | null;
  readonly returnFocusId: string;
  readonly leadAvatar: ReactNode;
  readonly onOpenWorker: (childThreadId: string) => void;
}

export function BotLiveTail({
  threadId,
  crew,
  presence,
  waiting,
  returnFocusId,
  leadAvatar,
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

  return (
    <div
      data-bot-tail={empty ? undefined : ""}
      data-approval-scope={returnFocusId}
      className="flex flex-col"
    >
      <AnimatePresence initial={false}>
        {asking.map((member) => (
          <Reveal key={member.delegationId} gap={CARD_GAP}>
            <CrewAskCard
              member={member}
              returnFocusId={returnFocusId}
              onRespond={(approvalId, input) => crew.respond(member, approvalId, input)}
            />
          </Reveal>
        ))}
        {crew.otherAsks.length > 0 && (
          <Reveal key="other-asks" gap={CARD_GAP}>
            <CrewApprovalList
              approvals={crew.otherAsks}
              returnFocusId={returnFocusId}
              onRespond={crew.respondOther}
              onOpenWorker={onOpenWorker}
            />
          </Reveal>
        )}
        {(waiting !== null || activity !== null) && (
          <Reveal key="lead" gap={ROW_GAP}>
            <LeadRow
              avatar={leadAvatar}
              returnFocusId={returnFocusId}
              line={leadLine(waiting, activity)}
            >
              {waiting === null && activity !== null && (
                <PresenceLine presence={activity} threadId={threadId} className="min-w-0 flex-1" />
              )}
              {waiting !== null && (
                <CrewWaitLine
                  waiting={waiting}
                  returnFocusId={returnFocusId}
                  className="min-w-0 flex-1 truncate text-left"
                  elapsed={
                    <InlineShow when={since !== null && active.length === 0}>
                      <span aria-hidden className="text-fg-faint">
                        {" · "}
                      </span>
                      {since !== null && <LiveElapsed since={since} className="text-fg-faint" />}
                    </InlineShow>
                  }
                />
              )}
            </LeadRow>
          </Reveal>
        )}
        {active.length > 0 && (
          <Reveal key="workers" gap={ROW_GAP}>
            <CrewWorkersLine members={crew.members} asking={asking} returnFocusId={returnFocusId} />
          </Reveal>
        )}
      </AnimatePresence>
    </div>
  );
}
