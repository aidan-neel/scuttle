import type { PendingApproval, ThreadTurn } from "@scuttle/contracts";
import { isQuestionApproval } from "./questionModel.ts";

const isBounce = (turn: Pick<ThreadTurn, "origin">): boolean => turn.origin === "bounce";

/** The turns the user reads. A bounce turn answers a worker, so it stays out of the transcript. */
export const visibleConversationTurns = <T extends Pick<ThreadTurn, "origin">>(
  turns: ReadonlyArray<T>,
): ReadonlyArray<T> => turns.filter((turn) => !isBounce(turn));

export const latestReplyTurn = (turns: ReadonlyArray<ThreadTurn>) =>
  turns.findLast(
    (turn) =>
      turn.status === "running" ||
      turn.assistantMessage.trim().length > 0 ||
      (turn.assistantAttachments?.length ?? 0) > 0,
  );

/** Permission requests that no visible turn renders. The question panel covers pending questions. */
export const hiddenPermissionRequests = (
  turns: ReadonlyArray<ThreadTurn>,
): ReadonlyArray<PendingApproval> =>
  turns
    .filter((turn) => isBounce(turn) && turn.status === "running")
    .flatMap((turn) => turn.approvals)
    .filter((approval) => approval.status === "pending" && !isQuestionApproval(approval));
