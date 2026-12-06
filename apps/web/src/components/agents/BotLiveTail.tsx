import { AnimatePresence, useReducedMotion } from "motion/react";
import { type ReactNode, useEffect, useState } from "react";
import { CardReveal } from "@/components/thread/ApprovalCard.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import type { Crew } from "@/components/thread/crew/useCrew.ts";
import { CrewApprovalList } from "@/components/thread/CrewApprovalsPanel.tsx";
import { QUIET_END, QUIET_SETTLE_MS } from "@/components/thread/endRoom.ts";
import { CrewAskCard } from "./CrewAskCard.tsx";

const CARD_GAP = "pt-3 pb-4.5";

/**
 * Whether the Lead's face stays on the crew row for a moment after the Lead stops waiting on its
 * workers with nothing else to show. The Lead usually wakes to their results, and its next work row
 * then takes the face straight from the crew row instead of the face gliding up to the last reply
 * and back down. Reduced motion lets go in the commit that ends the wait.
 */
export function useCrewRowHeld(waiting: boolean, leadBusy: boolean) {
  const smooth = useReducedMotion() !== true;
  const [row, setRow] = useState({ waiting, held: false });
  if (row.waiting !== waiting) setRow({ waiting, held: smooth && row.waiting && !leadBusy });
  else if (row.held && leadBusy) setRow({ waiting, held: false });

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

interface BotLiveTailProps {
  readonly crewRow: ReactNode;
  readonly crew: Crew;
  readonly returnFocusId: string;
  readonly onOpenWorker: (childThreadId: string) => void;
}

/**
 * The live end of the conversation: the crew row while workers run, then what the crew asks of
 * the user, a worker's approval or question and requests from workers this bot did not start. The
 * live row stays here as turns land above it, so it never remounts and keeps its open roster; once
 * its workers settle, its receipt moves under the turn it belongs to.
 */
export function BotLiveTail({ crewRow, crew, returnFocusId, onOpenWorker }: BotLiveTailProps) {
  const asking = crew.members.filter((member) => member.approval !== undefined);
  const empty = crewRow === null && asking.length === 0 && crew.otherAsks.length === 0;

  return (
    <div
      data-bot-tail={empty ? undefined : ""}
      {...{ [QUIET_END]: empty ? "" : undefined }}
      data-approval-scope={returnFocusId}
      className="flex flex-col"
    >
      <AnimatePresence initial={false}>
        {crewRow !== null && <HeightReveal key="crew-row">{crewRow}</HeightReveal>}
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
    </div>
  );
}
