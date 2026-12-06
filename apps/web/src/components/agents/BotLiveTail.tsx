import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CardReveal } from "@/components/thread/ApprovalCard.tsx";
import { returnFocusToComposer } from "@/components/thread/approvalFocus.ts";
import { BOT_GUTTER_AVATAR, BOT_INLINE_AVATAR } from "@/components/thread/botGutter.ts";
import { LiveElapsed, PresenceLine } from "@/components/thread/crew/PresenceLine.tsx";
import type { Crew } from "@/components/thread/crew/useCrew.ts";
import { CrewApprovalList } from "@/components/thread/CrewApprovalsPanel.tsx";
import { QUIET_END, QUIET_SETTLE_MS } from "@/components/thread/endRoom.ts";
import { CrewWaitLine } from "@/components/thread/WaitingLine.tsx";
import type { WaitingOn } from "@/components/thread/waitingOn.ts";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import { isMemberActive, type Presence } from "@/lib/livePresence.ts";
import { fadeSwap, spring, textSwap } from "@/lib/motion.ts";
import { cn } from "@/lib/utils.ts";
import { CrewAskCard } from "./CrewAskCard.tsx";
import { CrewWorkersLine } from "./CrewWorkersLine.tsx";
import { InlineShow } from "./InlineMotion.tsx";

const ROW_GAP = "pt-1.25";
const CARD_GAP = "pt-3 pb-4.5";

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

/**
 * Where the Lead's gutter face sits while the tail speaks for it. The slot stays out of the row's
 * clipped reveal and mirrors the row's box from its top edge, so it marks the row's centre on
 * every frame, even while the reveal is still opening.
 */
function LeadSlot() {
  return (
    <div className="relative h-0">
      <div className={cn("absolute inset-x-0 top-0", ROW_GAP)}>
        <div className="relative h-7">
          <span
            data-lead-slot=""
            className={cn(BOT_GUTTER_AVATAR, "top-1/2 h-6 w-0 -translate-y-1/2")}
          />
        </div>
      </div>
    </div>
  );
}

function LeadRow({
  avatar,
  line,
  busy,
  returnFocusId,
  children,
}: {
  readonly avatar: ReactNode;
  readonly line: string;
  readonly busy: boolean;
  readonly returnFocusId: string;
  readonly children: ReactNode;
}) {
  return (
    <div data-bot-lead="" className="flex h-7 min-w-0 items-center">
      {/* Positioned against the reading column, outside the row's clipped reveal. */}
      <span className={cn(BOT_INLINE_AVATAR, "absolute")}>{avatar}</span>
      <div className="flex min-w-0 flex-1 items-center @max-[54.5rem]/transcript:pl-8">
        <AnimatePresence initial={false}>
          {busy && (
            <motion.span
              key="spinner"
              aria-hidden
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: "auto", opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              transition={spring.snappy}
              className="flex shrink-0 overflow-x-clip"
            >
              <span className="flex pr-1.5">
                <DotSpinner variant="working" label="Working" className="size-3" />
              </span>
            </motion.span>
          )}
        </AnimatePresence>
        <div className="grid min-w-0 flex-1 items-center">
          <AnimatePresence initial={false}>
            <LeadLine key={line} returnFocusId={returnFocusId}>
              {children}
            </LeadLine>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

/** The Lead's own activity, worth a line of its own; waiting on workers has its own line. */
export const leadActivity = (presence: Presence | null): Presence | null =>
  presence === null || presence.kind === "settled" || presence.kind === "workers" ? null : presence;

/**
 * Whether the Lead's row stays up for a moment after the Lead stops waiting on workers with nothing
 * else to say. The Lead usually wakes to their results, and its next line then takes over the same
 * row instead of the row closing and opening again. Reduced motion lands the tail in the commit
 * that empties it, like the room under it.
 */
export function useLeadRowHeld(waiting: WaitingOn | null, leadShown: boolean) {
  const smooth = useReducedMotion() !== true;
  const waited = waiting !== null;
  const [row, setRow] = useState({ waited, held: false });
  if (row.waited !== waited) setRow({ waited, held: smooth && row.waited && !leadShown });
  else if (row.held && leadShown) setRow({ waited, held: false });

  useEffect(() => {
    if (!row.held) return;
    const timer = window.setTimeout(
      () => setRow((current) => ({ ...current, held: false })),
      QUIET_SETTLE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [row.held]);

  return row.held;
}

/** The permission card above already names what it asks, so the Lead's line only says it waits. */
const AWAITING_OK = "Waiting for your OK";

const leadLine = (waiting: WaitingOn | null, activity: Presence | null) => {
  if (waiting === null) return `presence:${activity?.phrase}`;
  return waiting.asking.length > 0 ? "answering" : "waiting";
};

interface BotLiveTailProps {
  readonly threadId: string;
  readonly crew: Crew;
  readonly presence: Presence | null;
  readonly waiting: WaitingOn | null;
  /** The Lead is paused on its own permission card. */
  readonly awaitingOk: boolean;
  /** The Lead's row stays up after the Lead stops waiting, from `useLeadRowHeld`. */
  readonly leadHeld: boolean;
  readonly returnFocusId: string;
  readonly leadAvatar: ReactNode;
  readonly onOpenWorker: (childThreadId: string) => void;
}

export function BotLiveTail({
  threadId,
  crew,
  presence,
  waiting,
  awaitingOk,
  leadHeld,
  returnFocusId,
  leadAvatar,
  onOpenWorker,
}: BotLiveTailProps) {
  const active = crew.members.filter(isMemberActive);
  const asking = crew.members.filter((member) => member.approval !== undefined);
  const lead = leadActivity(presence);
  const activity = lead !== null && awaitingOk ? { ...lead, phrase: AWAITING_OK } : lead;
  const leadShown = waiting !== null || activity !== null || leadHeld;
  const since = presence?.since ?? null;
  const empty =
    waiting === null &&
    activity === null &&
    active.length === 0 &&
    asking.length === 0 &&
    crew.otherAsks.length === 0;

  return (
    <div
      data-bot-tail={empty && !leadHeld ? undefined : ""}
      {...{ [QUIET_END]: empty ? "" : undefined }}
      data-approval-scope={returnFocusId}
      className="flex flex-col"
    >
      <AnimatePresence initial={false}>
        {asking.map((member) => (
          <CardReveal key={member.delegationId} inner={CARD_GAP}>
            <CrewAskCard
              member={member}
              returnFocusId={returnFocusId}
              onRespond={(approvalId, input) => crew.respond(member, approvalId, input)}
            />
          </CardReveal>
        ))}
        {crew.otherAsks.length > 0 && (
          <CardReveal key="other-asks" inner={CARD_GAP}>
            <CrewApprovalList
              approvals={crew.otherAsks}
              returnFocusId={returnFocusId}
              onRespond={crew.respondOther}
              onOpenWorker={onOpenWorker}
            />
          </CardReveal>
        )}
      </AnimatePresence>
      {leadShown && <LeadSlot />}
      <AnimatePresence initial={false}>
        {leadShown && (
          <HeightReveal key="lead">
            <div className={ROW_GAP}>
              <LeadRow
                avatar={leadAvatar}
                returnFocusId={returnFocusId}
                line={leadLine(waiting, activity)}
                busy={waiting === null && activity !== null && activity.tone === "default"}
              >
                {waiting === null && activity !== null && (
                  <PresenceLine
                    presence={activity}
                    threadId={threadId}
                    clock={active.length === 0}
                    className="min-w-0 flex-1"
                  />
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
            </div>
          </HeightReveal>
        )}
        {active.length > 0 && (
          <HeightReveal key="workers">
            <div className={ROW_GAP}>
              <CrewWorkersLine
                members={crew.members}
                asking={asking}
                returnFocusId={returnFocusId}
              />
            </div>
          </HeightReveal>
        )}
      </AnimatePresence>
    </div>
  );
}
