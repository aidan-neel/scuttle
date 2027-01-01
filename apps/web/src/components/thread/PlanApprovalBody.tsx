import { describeApiError } from "@scuttle/client-runtime";
import type { InteractionMode, PendingApproval, RespondApprovalInput } from "@scuttle/contracts";
import { useState } from "react";
import { PlanCheckpointCard } from "@/components/supervision/PlanCheckpointCard.tsx";
import { type ParsedPlan, parsePlan } from "@/components/supervision/planText.ts";
import { useApprovalFocusReturn } from "./approvalFocus.ts";
import { approvalActions } from "./approvalOptions.ts";

const PLAN_TITLES = new Set(["Approve plan", "Approve ExitPlanMode"]);

export const isPlanApproval = (approval: PendingApproval) => PLAN_TITLES.has(approval.title);

/**
 * The plan a reader in Plan Mode can edit. Elsewhere a plan is a plain request, and one the server
 * cut short is never sent back.
 */
export const checkpointPlan = (
  approval: PendingApproval,
  interactionMode: InteractionMode,
): ParsedPlan | null => {
  if (interactionMode !== "plan" || !isPlanApproval(approval) || approval.description === undefined)
    return null;
  if (approval.description.endsWith("…")) return null;
  return parsePlan(approval.description);
};

export function PlanApprovalBody({
  approval,
  plan,
  label,
  tracked,
  returnFocusId,
  onRespond,
}: {
  readonly approval: PendingApproval;
  readonly plan: ParsedPlan;
  readonly label: string;
  readonly tracked: boolean;
  readonly returnFocusId: string;
  readonly onRespond: (input: RespondApprovalInput) => Promise<void>;
}) {
  const { cardRef, respond } = useApprovalFocusReturn(returnFocusId, onRespond);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const answer = (role: "approve" | "deny", customText: string | null) => {
    const optionId = approvalActions(approval.options).find((a) => a.role === role)?.option.id;
    if (busy || optionId === undefined) return;
    setBusy(true);
    setError(null);
    void respond({ optionId, ...(customText === null ? {} : { customText }) })
      .catch((cause: unknown) => setError(describeApiError(cause, "Could not send your answer.")))
      .finally(() => setBusy(false));
  };

  return (
    <div
      ref={cardRef}
      data-approval-id={tracked ? approval.id : undefined}
      data-permission-card=""
      role="group"
      aria-label={label}
      tabIndex={-1}
      className="min-w-0 rounded-control outline-none focus-visible:shadow-focus"
    >
      <PlanCheckpointCard
        plan={plan}
        busy={busy}
        error={error}
        onStart={(edited) => answer("approve", edited)}
        onCancel={() => answer("deny", null)}
      />
    </div>
  );
}
