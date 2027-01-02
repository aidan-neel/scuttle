import type { PendingApproval, ThreadDetail, ThreadTurn } from "@scuttle/contracts";
import { isPartialWakeup, isWakeup } from "@scuttle/shared/partialWakeup";
import { extractSentAgentMessages } from "./agentMessageModel.ts";
import { isQuestionApproval } from "./questionModel.ts";

const isBounce = (turn: Pick<ThreadTurn, "origin">): boolean => turn.origin === "bounce";

type VisibleFields = Pick<ThreadTurn, "origin" | "userNote">;

const noteTurn = <T extends VisibleFields>(turn: T, userNote: string): T => ({
  ...turn,
  origin: "system",
  assistantMessage: userNote,
  thinkingText: "",
  activities: [],
  approvals: [],
});

/**
 * The turns the user reads. A bounce turn answers a worker, so it stays out of the transcript,
 * except for a note it holds for the user, which reads as a turn of its own.
 */
export const visibleConversationTurns = <T extends VisibleFields>(
  turns: ReadonlyArray<T>,
): ReadonlyArray<T> =>
  turns.flatMap((turn) => {
    if (!isBounce(turn)) return [turn];
    return turn.userNote === undefined ? [] : [noteTurn(turn, turn.userNote)];
  });

/**
 * A wake-up may end without a word, and then stays out of the chat. While it runs it shows as work
 * in progress, unless other workers run too: the live crew row already says that work goes on.
 */
const isQuietWakeup = (
  turn: ThreadTurn,
  { checkpoints, visualizations }: Pick<ThreadDetail, "checkpoints" | "visualizations">,
): boolean =>
  (turn.status === "completed"
    ? isWakeup(turn.origin, turn.userMessage)
    : turn.status === "running" && isPartialWakeup(turn.origin, turn.userMessage)) &&
  turn.assistantMessage.trim().length === 0 &&
  (turn.assistantAttachments?.length ?? 0) === 0 &&
  turn.approvals.length === 0 &&
  extractSentAgentMessages(turn.activities).length === 0 &&
  !checkpoints?.some(
    (checkpoint) => checkpoint.turnId === turn.id && checkpoint.filesChanged > 0,
  ) &&
  !visualizations?.some((viz) => viz.turnId === turn.id);

type LeadChat = Pick<ThreadDetail, "turns" | "checkpoints" | "visualizations">;

/** The turns of a lead's chat: only those that hold something for the user. */
export const leadConversationTurns = (detail: LeadChat): ReadonlyArray<ThreadTurn> =>
  visibleConversationTurns(detail.turns).filter((turn) => !isQuietWakeup(turn, detail));

export const latestReplyTurn = (turns: ReadonlyArray<ThreadTurn>) =>
  turns.findLast(
    (turn) =>
      (turn.status === "running" && !isWakeup(turn.origin, turn.userMessage)) ||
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
