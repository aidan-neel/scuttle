import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import type { ThreadTurn } from "@scuttle/contracts";
import type { ReactNode } from "react";
import { BOT_GUTTER_AVATAR, BOT_LEAD_AVATAR_LAYOUT_ID } from "@/components/thread/botGutter.ts";
import { AvatarStack } from "@/components/thread/crew/AvatarStack.tsx";
import { LiveElapsed, PresenceLine } from "@/components/thread/crew/PresenceLine.tsx";
import type { Crew, CrewMember } from "@/components/thread/crew/useCrew.ts";
import { CrewApprovalList } from "@/components/thread/CrewApprovalsPanel.tsx";
import { WaitingLine } from "@/components/thread/WaitingLine.tsx";
import { describeWaitingOn, type WaitingOn } from "@/components/thread/waitingOn.ts";
import { isMemberActive, type Presence } from "@/lib/livePresence.ts";
import { fadeSwap, heightReveal, spring, textSwap } from "@/lib/motion.ts";
import { cn } from "@/lib/utils.ts";
import { CrewAskCard } from "./CrewAskCard.tsx";

function Reveal({ children }: { readonly children: ReactNode }) {
  const present = useIsPresent();

  return (
    <motion.div
      data-leaving={present ? undefined : ""}
      inert={!present}
      {...heightReveal}
      className="overflow-y-clip"
    >
      <div className="pt-3">{children}</div>
    </motion.div>
  );
}

function LeadLine({ children }: { readonly children: ReactNode }) {
  const present = useIsPresent();
  const reduced = useReducedMotion() === true;

  return (
    <motion.div
      data-leaving={present ? undefined : ""}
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
  children,
}: {
  readonly avatar: ReactNode;
  readonly line: string;
  readonly children: ReactNode;
}) {
  return (
    <div data-bot-lead="" className="relative grid min-h-7 min-w-0 items-center">
      <span className={cn(BOT_GUTTER_AVATAR, "top-1/2 -translate-y-1/2")}>
        <motion.span
          layoutId={BOT_LEAD_AVATAR_LAYOUT_ID}
          transition={spring.layout}
          className="block"
        >
          {avatar}
        </motion.span>
      </span>
      <AnimatePresence initial={false}>
        <LeadLine key={line}>{children}</LeadLine>
      </AnimatePresence>
    </div>
  );
}

function CrewWorkersLine({
  active,
  asking,
}: {
  readonly active: ReadonlyArray<CrewMember>;
  readonly asking: CrewMember | undefined;
}) {
  const first = active[0];
  if (first === undefined) return null;
  const since = active.map((member) => member.createdAt).toSorted()[0] ?? first.createdAt;
  const who = active.length === 1 ? first.name : `${active.length} workers`;

  return (
    <p
      data-crew-workers=""
      className="flex h-7 min-w-0 items-center gap-2 text-label text-fg-muted"
    >
      <AvatarStack faces={active.map((member) => ({ ...member, id: member.delegationId }))} />
      <span className="min-w-0 truncate">
        <span className="font-medium text-fg-secondary">{who}</span> working
        <span className="text-fg-faint">
          {" · "}
          <LiveElapsed since={since} />
        </span>
        <AnimatePresence initial={false}>
          {asking !== undefined && (
            <motion.span
              key="asking"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={spring.snappy}
            >
              <span className="text-fg-faint">{" · "}</span>
              <span className="text-warning">{asking.name} needs you</span>
            </motion.span>
          )}
        </AnimatePresence>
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
  /** The turn the tail sits under. Its changes push the tail, which then glides instead of jumping. */
  readonly underTurn: ThreadTurn | undefined;
  readonly onOpenWorker: (childThreadId: string) => void;
}

export function BotLiveTail({
  threadId,
  crew,
  presence,
  waiting,
  returnFocusId,
  leadAvatar,
  underTurn,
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
    <motion.div
      data-bot-tail={empty ? undefined : ""}
      data-approval-scope={returnFocusId}
      layout="position"
      layoutDependency={underTurn}
      initial={false}
      animate={{ paddingTop: empty ? 0 : 8 }}
      transition={{ ...spring.snappy, layout: spring.layout }}
      className="flex flex-col"
    >
      <AnimatePresence initial={false}>
        {asking.map((member) => (
          <Reveal key={member.delegationId}>
            <CrewAskCard
              member={member}
              returnFocusId={returnFocusId}
              onRespond={(approvalId, input) => crew.respond(member, approvalId, input)}
            />
          </Reveal>
        ))}
        {crew.otherAsks.length > 0 && (
          <Reveal key="other-asks">
            <CrewApprovalList
              approvals={crew.otherAsks}
              returnFocusId={returnFocusId}
              onRespond={crew.respondOther}
              onOpenWorker={onOpenWorker}
            />
          </Reveal>
        )}
        {(waiting !== null || activity !== null) && (
          <Reveal key="lead">
            <LeadRow
              avatar={leadAvatar}
              line={
                waiting === null
                  ? `presence:${activity?.phrase}`
                  : `waiting:${describeWaitingOn(waiting)}`
              }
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
          <Reveal key="workers">
            <CrewWorkersLine active={active} asking={asking[0]} />
          </Reveal>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
