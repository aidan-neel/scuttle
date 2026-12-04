import { QuestionCircle as QuestionCircleIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { PendingApproval, RespondApprovalInput } from "@scuttle/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MarkdownView } from "./MarkdownView.tsx";
import { isQuestionApproval } from "./questionModel.ts";
import { ResolvedQuestionCard } from "./ResolvedQuestionCard.tsx";

interface ApprovalCardProps {
  readonly approval: PendingApproval;
  readonly onRespond: (input: RespondApprovalInput) => Promise<void>;
}

const approvalTitle = (approval: PendingApproval) =>
  approval.title === "Approve ExitPlanMode" ? "Approve plan" : approval.title;

export function ApprovalCard({ approval, onRespond }: ApprovalCardProps) {
  if (isQuestionApproval(approval)) {
    return approval.status === "resolved" ? <ResolvedQuestionCard approval={approval} /> : null;
  }
  if (approval.status === "resolved") return null;

  return (
    <div
      data-approval-id={approval.id}
      role="group"
      aria-label={`Input needed: ${approvalTitle(approval)}`}
      tabIndex={-1}
      className="my-4 rounded-card bg-panel p-4 shadow-raised outline-none focus-visible:shadow-focus"
    >
      <div className="flex items-start gap-2.5">
        <Icon icon={QuestionCircleIcon} className="mt-0.5 size-[1.0625rem] shrink-0 text-input" />
        <PermissionPrompt approval={approval} onRespond={onRespond} />
      </div>
    </div>
  );
}

const optionVariant = (optionId: string, index: number) => {
  if (optionId === "decline" || optionId.startsWith("reject")) return "destructive";
  return index === 0 ? "primary" : "secondary";
};

export function PermissionPrompt({ approval, onRespond }: ApprovalCardProps) {
  const title = approvalTitle(approval);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = (optionId: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    void onRespond({ optionId })
      .catch((cause: unknown) => setError(describeApiError(cause, "Could not send your answer.")))
      .finally(() => setBusy(false));
  };

  return (
    <div className="min-w-0 flex-1 space-y-2">
      <div className="text-body font-medium text-fg">{title}</div>
      {approval.description &&
        (title === "Approve plan" ? (
          <MarkdownView content={approval.description} />
        ) : (
          <p className="whitespace-pre-line text-label text-fg-secondary">{approval.description}</p>
        ))}
      {approval.command && (
        <pre className="overflow-x-auto rounded-control bg-chrome px-3 py-2 font-mono text-[0.8125rem] text-fg-secondary">
          {approval.command}
        </pre>
      )}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {approval.options.map((option, index) => (
          <Button
            key={option.id}
            variant={optionVariant(option.id, index)}
            size="md"
            disabled={busy}
            onClick={() => pick(option.id)}
          >
            {option.label}
          </Button>
        ))}
      </div>
      {error !== null && (
        <p role="alert" className="text-label text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
