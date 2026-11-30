import type { ThreadTurn } from "@scuttle/contracts";
import type { ApprovalId } from "@scuttle/shared/ids";
import { findPendingQuestion, isQuestionApproval } from "./questionModel.ts";

export interface PendingInput {
  readonly permissionId: ApprovalId | null;
  readonly questionId: ApprovalId | null;
}

export const findPendingPermissionId = (turns: ReadonlyArray<ThreadTurn>): ApprovalId | null => {
  for (const turn of turns) {
    if (turn.status !== "running") continue;
    const match = turn.approvals.find(
      (approval) => approval.status === "pending" && !isQuestionApproval(approval),
    );
    if (match !== undefined) return match.id;
  }
  return null;
};

export const findPendingInput = (turns: ReadonlyArray<ThreadTurn>): PendingInput => ({
  permissionId: findPendingPermissionId(turns),
  questionId: findPendingQuestion(turns)?.id ?? null,
});
