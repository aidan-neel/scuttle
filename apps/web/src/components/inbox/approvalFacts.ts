import type { PendingApproval, RespondApprovalInput } from "@scuttle/contracts";
import { normalizeApprovalQuestions } from "@/components/thread/questionModel.ts";
import type { RiskTier } from "./commandRisk.ts";
import type { BudgetPause } from "./inboxSources.ts";
import { answerWithOption } from "./questionAnswer.ts";

const CONTINUE = "Continue";

export const budgetPauses = (
  asks: ReadonlyMap<string, PendingApproval>,
): ReadonlyArray<BudgetPause> =>
  [...asks.values()].flatMap((approval) =>
    approval.budget === undefined ? [] : [{ approval, budget: approval.budget }],
  );

/** A floor rule or a known risk is high. Any other ask leaves the tier to the command itself. */
export const policyRisk = (approval: PendingApproval | undefined): RiskTier | undefined => {
  const policy = approval?.policy;
  if (policy?.verdict !== "ask") return undefined;
  return policy.layer === "floor" || policy.ruleId === "builtin.risk" ? "high" : undefined;
};

export const resumeInput = (approval: PendingApproval): RespondApprovalInput => {
  const [question] = normalizeApprovalQuestions(approval);
  if (question === undefined) throw new Error("This run can’t be continued from here.");
  return answerWithOption(approval, question, CONTINUE);
};
