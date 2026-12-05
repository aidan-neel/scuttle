import { QuestionCircle as QuestionCircleIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { PendingApproval, RespondApprovalInput } from "@scuttle/contracts";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { heightReveal } from "@/lib/motion.ts";
import { cn } from "@/lib/utils.ts";
import { useApprovalFocusReturn } from "./approvalFocus.ts";
import { MarkdownView } from "./MarkdownView.tsx";
import { isQuestionApproval } from "./questionModel.ts";
import { ResolvedQuestionCard } from "./ResolvedQuestionCard.tsx";

interface PermissionPromptProps {
  readonly approval: PendingApproval;
  readonly onRespond: (input: RespondApprovalInput) => Promise<void>;
}

interface ApprovalCardProps extends PermissionPromptProps {
  /** The composer that takes focus back once the last card here is answered. */
  readonly returnFocusId: string;
}

const approvalTitle = (approval: PendingApproval) =>
  approval.title === "Approve ExitPlanMode" ? "Approve plan" : approval.title;

export function ApprovalCard({ approval, returnFocusId, onRespond }: ApprovalCardProps) {
  if (isQuestionApproval(approval)) {
    return (
      <AnimatePresence initial={false}>
        {approval.status === "resolved" && (
          <motion.div key="receipt" {...heightReveal} className="mb-0 overflow-y-clip">
            <div className="pb-3">
              <ResolvedQuestionCard approval={approval} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    );
  }
  if (approval.status === "resolved") return null;

  return (
    <PermissionCard
      variant="turn"
      approval={approval}
      returnFocusId={returnFocusId}
      onRespond={onRespond}
    />
  );
}

type PermissionCardProps = ApprovalCardProps &
  ({ readonly variant: "turn" } | { readonly variant: "crew"; readonly asker: string });

export function PermissionCard(props: PermissionCardProps) {
  const { approval, returnFocusId, onRespond } = props;
  const { cardRef, respond } = useApprovalFocusReturn(returnFocusId, onRespond);
  const title = approvalTitle(approval);
  const turn = props.variant === "turn";
  const label = turn ? `Input needed: ${title}` : `${props.asker} needs approval: ${title}`;

  return (
    <div
      ref={cardRef}
      data-approval-id={turn ? approval.id : undefined}
      data-permission-card=""
      role="group"
      aria-label={label}
      tabIndex={-1}
      className={cn(
        "outline-none focus-visible:shadow-focus",
        turn ? "my-4 rounded-card bg-panel p-4 shadow-raised" : "rounded-control",
      )}
    >
      <div className="flex items-start gap-2.5">
        {turn && (
          <Icon icon={QuestionCircleIcon} className="mt-0.5 size-[1.0625rem] shrink-0 text-input" />
        )}
        <PermissionPrompt approval={approval} onRespond={respond} />
      </div>
    </div>
  );
}

const optionVariant = (optionId: string, index: number) => {
  if (optionId === "decline" || optionId.startsWith("reject")) return "destructive";
  return index === 0 ? "primary" : "secondary";
};

export function PermissionPrompt({ approval, onRespond }: PermissionPromptProps) {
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
