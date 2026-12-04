import { QuestionCircle as QuestionCircleIcon } from "@mynaui/icons-react";
import type { CrewApproval, RespondApprovalInput } from "@scuttle/contracts";
import { useNavigate } from "@tanstack/react-router";
import { Icon } from "@/components/ui/Icon.tsx";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import { PermissionPrompt } from "./ApprovalCard.tsx";
import { isQuestionApproval } from "./questionModel.ts";
import { QuestionWizard } from "./QuestionWizard.tsx";
import { useCrewApprovals } from "./useCrewApprovals.ts";

type RespondToWorker = (
  childThreadId: string,
  approvalId: string,
  input: RespondApprovalInput,
) => Promise<void>;

export const crewApprovalsHeading = (approvals: ReadonlyArray<CrewApproval>): string => {
  const workers = new Set(approvals.map((item) => item.childThreadId)).size;
  const questions = approvals.filter((item) => isQuestionApproval(item.approval)).length;
  const one = workers === 1;
  if (questions === 0)
    return one ? "A subagent needs your approval" : `${workers} subagents need your approval`;
  if (questions === approvals.length)
    return one ? "A subagent has a question" : `${workers} subagents have questions`;
  return one ? "A subagent is waiting on you" : `${workers} subagents are waiting on you`;
};

function CrewApprovalRow({
  item,
  returnFocusId,
  onRespond,
  onOpenWorker,
}: {
  readonly item: CrewApproval;
  readonly returnFocusId: string;
  readonly onRespond: RespondToWorker;
  readonly onOpenWorker: (childThreadId: string) => void;
}) {
  const { approval, childThreadId } = item;
  const question = isQuestionApproval(approval);

  return (
    <li className="flex flex-col gap-2 border-t border-line pt-2.5 first:border-t-0 first:pt-0">
      <div className="flex min-w-0 items-center gap-1.5 text-meta">
        <button
          type="button"
          onClick={() => onOpenWorker(childThreadId)}
          className="min-w-0 cursor-pointer truncate rounded-chip text-left font-medium text-fg-secondary outline-none hover:text-fg focus-visible:shadow-focus"
        >
          {item.key ? `${item.key} · ${item.title}` : item.title}
        </button>
        <span className="shrink-0 text-fg-muted">
          {question ? "asks a question" : "needs approval"}
        </span>
      </div>
      {question ? (
        <div className="rounded-composer shadow-[inset_0_0_0_1px_var(--color-edge)]">
          <QuestionWizard
            approval={approval}
            returnFocusId={returnFocusId}
            scoped
            onRespond={(approvalId, input) => onRespond(childThreadId, approvalId, input)}
          />
        </div>
      ) : (
        <PermissionPrompt
          approval={approval}
          onRespond={(input) => onRespond(childThreadId, approval.id, input)}
        />
      )}
    </li>
  );
}

export function CrewApprovalList({
  approvals,
  returnFocusId,
  onRespond,
  onOpenWorker,
}: {
  readonly approvals: ReadonlyArray<CrewApproval>;
  readonly returnFocusId: string;
  readonly onRespond: RespondToWorker;
  readonly onOpenWorker: (childThreadId: string) => void;
}) {
  if (approvals.length === 0) return null;

  return (
    <section
      aria-label="Subagents waiting on you"
      className="rounded-card bg-panel p-3 shadow-raised"
    >
      <div className="mb-2.5 flex items-center gap-2">
        <Icon icon={QuestionCircleIcon} className="size-[1.0625rem] shrink-0 text-input" />
        <span className="text-label font-medium text-fg">{crewApprovalsHeading(approvals)}</span>
      </div>
      <ul className="flex flex-col gap-2.5">
        {approvals.map((item) => (
          <CrewApprovalRow
            key={item.approval.id}
            item={item}
            returnFocusId={returnFocusId}
            onRespond={onRespond}
            onOpenWorker={onOpenWorker}
          />
        ))}
      </ul>
    </section>
  );
}

export function CrewApprovalsPanel({
  threadId,
  returnFocusId,
}: {
  readonly threadId: string;
  readonly returnFocusId: string;
}) {
  const navigate = useNavigate();
  const { respondApproval } = useWorkspaceActions();
  const { approvals, resolve } = useCrewApprovals(threadId);

  return (
    <CrewApprovalList
      approvals={approvals}
      returnFocusId={returnFocusId}
      onRespond={(childThreadId, approvalId, input) =>
        respondApproval(childThreadId, approvalId, input).then(() => resolve(approvalId))
      }
      onOpenWorker={(childThreadId) =>
        void navigate({ to: "/threads/$threadId", params: { threadId: childThreadId } })
      }
    />
  );
}
