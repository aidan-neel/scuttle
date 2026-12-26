import { AnimatePresence } from "motion/react";
import { type ReactNode, use } from "react";
import { CardReveal } from "@/components/thread/ApprovalCard.tsx";
import { HeightReveal } from "@/components/ui/HeightReveal.tsx";
import type { Crew } from "@/components/thread/crew/useCrew.ts";
import { returnFocusToComposer } from "@/components/thread/approvalFocus.ts";
import { CrewApprovalList } from "@/components/thread/CrewApprovalsPanel.tsx";
import { markQuietEnd, QUIET_END } from "@/components/thread/endRoom.ts";
import { HoldEndContext, holdNoRoom } from "@/lib/useMeasuredHeight.ts";
import { CrewAskCard } from "./CrewAskCard.tsx";

const CARD_GAP = "pt-3 pb-4.5";

const returnFocusFrom = (box: HTMLElement, returnFocusId: string) => {
  if (box.contains(document.activeElement)) returnFocusToComposer(returnFocusId);
};

interface BotLiveTailProps {
  /** The row of active workers, or null when there are none. */
  readonly crewRow: ReactNode;
  /** The last worker was stopped, so no wake-up turn follows to fill the room it leaves. */
  readonly crewStopped: boolean;
  readonly crew: Crew;
  readonly returnFocusId: string;
  readonly onOpenWorker: (childThreadId: string) => void;
}

/**
 * The live end of the conversation: the crew row while workers are active, then what the crew asks
 * of the user, a worker's approval or question and requests from workers this bot did not start.
 * The row stays here as turns land above it, so it never remounts and keeps its open roster, and it
 * leaves whole when its last worker settles.
 */
export function BotLiveTail({
  crewRow,
  crewStopped,
  crew,
  returnFocusId,
  onOpenWorker,
}: BotLiveTailProps) {
  const holdEnd = use(HoldEndContext);
  const asking = crew.members.filter((member) => member.approval !== undefined);
  const empty = crewRow === null && asking.length === 0 && crew.otherAsks.length === 0;

  return (
    <div
      ref={empty ? markQuietEnd : undefined}
      data-bot-tail={empty ? undefined : ""}
      {...{ [QUIET_END]: empty ? "" : undefined }}
      data-approval-scope={returnFocusId}
      className="flex flex-col"
    >
      <HoldEndContext value={crewStopped ? holdNoRoom : holdEnd}>
        <AnimatePresence initial={false}>
          {crewRow !== null && (
            <HeightReveal key="crew-row" onLeave={(box) => returnFocusFrom(box, returnFocusId)}>
              {crewRow}
            </HeightReveal>
          )}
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
      </HoldEndContext>
    </div>
  );
}
