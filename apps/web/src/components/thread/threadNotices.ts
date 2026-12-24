import type { ThreadStatus, ThreadTurn } from "@scuttle/contracts";
import { visibleConversationTurns } from "./conversationTurns.ts";

export const threadNotices = (input: {
  readonly submitError: string | null;
  readonly status: ThreadStatus;
  readonly turns: ReadonlyArray<Pick<ThreadTurn, "status" | "origin" | "userNote">>;
}): ReadonlyArray<string> => {
  const { submitError, status, turns } = input;
  // A run that fails reports the thread's error a moment before its turn settles as failed, and
  // that turn shows the error itself.
  const last = visibleConversationTurns(turns.slice(-1)).at(0)?.status;
  const shownByTurn = last === "failed" || last === "running";
  const runError = status.kind === "error" && !shownByTurn ? status.message.trim() : "";
  const notices = [runError, submitError ?? ""].filter((text) => text !== "");
  return [...new Set(notices)];
};
