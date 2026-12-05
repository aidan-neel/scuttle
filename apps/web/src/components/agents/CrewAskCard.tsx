import type { RespondApprovalInput } from "@scuttle/contracts";
import { ASK_CARD, AskHeader, PermissionCard } from "@/components/thread/ApprovalCard.tsx";
import type { CrewMember } from "@/components/thread/crew/useCrew.ts";
import { isQuestionApproval } from "@/components/thread/questionModel.ts";
import { QuestionWizard } from "@/components/thread/QuestionWizard.tsx";
import { SubagentInlineLink } from "@/components/thread/SubagentInlineLink.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { cn } from "@/lib/utils.ts";

export function CrewAskCard({
  member,
  returnFocusId,
  onRespond,
}: {
  readonly member: CrewMember;
  readonly returnFocusId: string;
  readonly onRespond: (approvalId: string, input: RespondApprovalInput) => Promise<void>;
}) {
  const approval = member.approval?.approval;
  if (approval === undefined) return null;
  const question = isQuestionApproval(approval);

  return (
    <div data-crew-ask={approval.id} className={cn(ASK_CARD, !question && "max-w-[35rem]")}>
      <AskHeader
        face={
          <BotIdenticon
            avatar={member.avatar}
            seed={member.avatarSeed}
            size="sm"
            mood="waiting"
            ringed
          />
        }
      >
        <SubagentInlineLink
          threadId={member.childThreadId}
          glyph="none"
          label={<span className="font-medium">{member.name}</span>}
        />{" "}
        {question ? "has a question" : "needs your approval"}
      </AskHeader>
      {question ? (
        <QuestionWizard
          approval={approval}
          returnFocusId={returnFocusId}
          scoped
          onRespond={onRespond}
        />
      ) : (
        <div className="px-2.5 pt-2 pb-2.5">
          <PermissionCard
            variant="crew"
            asker={member.name}
            approval={approval}
            returnFocusId={returnFocusId}
            onRespond={(input) => onRespond(approval.id, input)}
          />
        </div>
      )}
    </div>
  );
}
