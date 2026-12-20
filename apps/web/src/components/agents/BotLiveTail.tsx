import { AnimatePresence } from "motion/react";
import type { ReactNode } from "react";
import { CompactingRow, type CompactingNotice } from "@/components/thread/CompactingRow.tsx";
import { CardReveal } from "@/components/thread/ApprovalCard.tsx";
import { HANDED_OVER, HeightReveal } from "@/components/ui/HeightReveal.tsx";
import type { Crew } from "@/components/thread/crew/useCrew.ts";
import { returnFocusToComposer } from "@/components/thread/approvalFocus.ts";
import { CrewApprovalList } from "@/components/thread/CrewApprovalsPanel.tsx";
import { markQuietEnd, QUIET_END } from "@/components/thread/endRoom.ts";
import { CrewAskCard } from "./CrewAskCard.tsx";

const CARD_GAP = "pt-3 pb-4.5";

const returnFocusFrom = (box: HTMLElement, returnFocusId: string) => {
  if (box.contains(document.activeElement)) returnFocusToComposer(returnFocusId);
};

interface BotLiveTailProps {
  readonly compactingNotice?: CompactingNotice | null;
  readonly crewRow: ReactNode;
  /** Whether any of the row's workers still runs; a settled row is only a receipt waiting here. */
  readonly crewRowLive: boolean;
  /** The row leaves for a copy under its turn that lands exactly where it sits. */
  readonly handingOver: boolean;
  readonly crew: Crew;
  readonly returnFocusId: string;
  readonly onOpenWorker: (childThreadId: string) => void;
}

/**
 * The live end of the conversation: the crew row while workers run, then what the crew asks of
 * the user, a worker's approval or question and requests from workers this bot did not start. The
 * live row stays here as turns land above it, so it never remounts and keeps its open roster. Once
 * its workers settle it turns into its receipt in place, and when a newer turn lands below, a copy
 * under its turn takes its place in the same frame, so the receipt never moves.
 */
export function BotLiveTail({
  compactingNotice = null,
  crewRow,
  crewRowLive,
  handingOver,
  crew,
  returnFocusId,
  onOpenWorker,
}: BotLiveTailProps) {
  const asking = crew.members.filter((member) => member.approval !== undefined);
  const empty =
    compactingNotice === null && !crewRowLive && asking.length === 0 && crew.otherAsks.length === 0;

  const compacting = compactingNotice !== null && (
    <HeightReveal key="compacting">
      <CompactingRow notice={compactingNotice} />
    </HeightReveal>
  );

  return (
    <div
      ref={empty ? markQuietEnd : undefined}
      data-bot-tail={empty ? undefined : ""}
      {...{ [QUIET_END]: empty ? "" : undefined }}
      data-approval-scope={returnFocusId}
      className="flex flex-col"
    >
      <AnimatePresence initial={false} custom={handingOver ? HANDED_OVER : undefined}>
        {crewRow !== null && (
          <HeightReveal key="crew-row" onLeave={(box) => returnFocusFrom(box, returnFocusId)}>
            {crewRow}
          </HeightReveal>
        )}
        {crewRow !== null && compacting}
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
        {crewRow === null && compacting}
      </AnimatePresence>
    </div>
  );
}
