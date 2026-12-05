import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { returnFocusToComposer } from "@/components/thread/approvalFocus.ts";
import {
  BOT_GUTTER_AVATAR,
  BOT_INLINE_AVATAR,
  BOT_LEAD_AVATAR_LAYOUT_ID,
} from "@/components/thread/botGutter.ts";
import { AvatarStack } from "@/components/thread/crew/AvatarStack.tsx";
import { LiveElapsed, PresenceLine } from "@/components/thread/crew/PresenceLine.tsx";
import type { Crew, CrewMember } from "@/components/thread/crew/useCrew.ts";
import { CrewApprovalList } from "@/components/thread/CrewApprovalsPanel.tsx";
import { WaitingLine } from "@/components/thread/WaitingLine.tsx";
import type { WaitingOn } from "@/components/thread/waitingOn.ts";
import { countCrew, isMemberActive, type Presence } from "@/lib/livePresence.ts";
import { fadeSwap, heightReveal, spring, textSwap } from "@/lib/motion.ts";
import { cn } from "@/lib/utils.ts";
import { CrewAskCard } from "./CrewAskCard.tsx";

const ROW_GAP = "pt-1.25";
const CARD_GAP = "pt-3 pb-4.5";

const RESEAT_MS = 250;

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

function Swap({ text, children }: { readonly text: string; readonly children: ReactNode }) {
  const reduced = useReducedMotion() === true;

  return (
    <span className="inline-grid">
      <AnimatePresence initial={false}>
        <motion.span
          key={text}
          {...(reduced ? fadeSwap : textSwap)}
          className="[grid-area:1/1] whitespace-nowrap"
        >
          {children}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

const SEPARATOR = <span className="text-fg-faint">{" · "}</span>;

function CrewWorkersLine({
  members,
  asking,
}: {
  readonly members: ReadonlyArray<CrewMember>;
  readonly asking: ReadonlyArray<CrewMember>;
}) {
  const active = members.filter(isMemberActive);
  const first = active[0];
  if (first === undefined) return null;
  const working = members.filter((member) => isMemberActive(member) && member.ask === undefined);
  const { working: workingCount } = countCrew(members);
  const who = workingCount === 1 ? (working[0]?.name ?? first.name) : `${workingCount} workers`;
  const since = active.map((member) => member.createdAt).toSorted()[0] ?? first.createdAt;
  const asker = asking[0];
  const needs = asking.length === 1 ? `${asker?.name} needs you` : `${asking.length} need you`;

  return (
    <p
      data-crew-workers=""
      className="flex h-7 min-w-0 items-center gap-2 text-label text-fg-muted"
    >
      <AvatarStack faces={active.map((member) => ({ ...member, id: member.delegationId }))} />
      <span className="min-w-0 truncate">
        {workingCount > 0 && (
          <>
            <Swap text={who}>
              <span className="font-medium text-fg-secondary">{who}</span> working
            </Swap>
            {SEPARATOR}
          </>
        )}
        <AnimatePresence initial={false}>
          {asker !== undefined && (
            <motion.span
              key="asking"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={spring.snappy}
            >
              <span className="text-warning">{needs}</span>
              {SEPARATOR}
            </motion.span>
          )}
        </AnimatePresence>
        <LiveElapsed since={since} className="text-fg-faint" />
      </span>
    </p>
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
  /**
   * The turn the tail sits under. A new one pushes a showing tail, which hides, glides past the
   * new turn and fades back in, instead of jumping or sliding over it.
   */
  readonly underTurnId: string | undefined;
  readonly onOpenWorker: (childThreadId: string) => void;
}

export function BotLiveTail({
  threadId,
  crew,
  presence,
  waiting,
  returnFocusId,
  leadAvatar,
  underTurnId,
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
  const reduced = useReducedMotion() === true;
  const [glide, setGlide] = useState({ turnId: underTurnId, empty, clearing: false, count: 0 });
  const [reseating, setReseating] = useState(false);
  if (glide.turnId !== underTurnId || glide.empty !== empty) {
    const shows = !glide.empty || glide.clearing;
    const shifted = glide.turnId !== underTurnId && shows;
    setGlide({
      turnId: underTurnId,
      empty,
      clearing: shows && empty,
      count: glide.count + (shifted ? 1 : 0),
    });
    if (shifted && !reduced) setReseating(true);
  }

  useEffect(() => {
    if (!reseating) return;
    const timer = setTimeout(() => setReseating(false), RESEAT_MS);
    return () => clearTimeout(timer);
  }, [reseating]);

  return (
    <motion.div
      data-bot-tail={empty ? undefined : ""}
      data-approval-scope={returnFocusId}
      layout="position"
      layoutDependency={glide.count}
      initial={false}
      animate={{ opacity: reseating ? 0 : 1 }}
      transition={{ opacity: reseating ? { duration: 0 } : spring.snappy, layout: spring.snappy }}
      onLayoutAnimationComplete={() => setReseating(false)}
      className="flex flex-col pt-1.5"
    >
      <AnimatePresence
        initial={false}
        onExitComplete={() => setGlide((current) => ({ ...current, clearing: false }))}
      >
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
              line={waiting === null ? `presence:${activity?.phrase}` : "waiting"}
            >
              {waiting === null && activity !== null && (
                <PresenceLine presence={activity} threadId={threadId} className="min-w-0 flex-1" />
              )}
              {waiting !== null && (
                <WaitingLine
                  waiting={waiting}
                  returnFocusId={returnFocusId}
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
              )}
            </LeadRow>
          </Reveal>
        )}
        {active.length > 0 && (
          <Reveal key="workers" gap={ROW_GAP}>
            <CrewWorkersLine members={crew.members} asking={asking} />
          </Reveal>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
