import type { ThreadTurn } from "@scuttle/contracts";
import type { ApprovalId } from "@scuttle/shared/ids";
import { findPendingQuestion, isQuestionApproval } from "./questionModel.ts";

interface PendingInput {
  readonly permissionId: ApprovalId | null;
  readonly questionId: ApprovalId | null;
}

export const findPendingPermissionId = (turns: ReadonlyArray<ThreadTurn>): ApprovalId | null => {
  const latest = turns.at(-1);
  if (latest?.status !== "running") return null;
  const match = latest.approvals.find(
    (approval) => approval.status === "pending" && !isQuestionApproval(approval),
  );
  return match?.id ?? null;
};

export const findPendingInput = (turns: ReadonlyArray<ThreadTurn>): PendingInput => ({
  permissionId: findPendingPermissionId(turns),
  questionId: findPendingQuestion(turns)?.id ?? null,
});
