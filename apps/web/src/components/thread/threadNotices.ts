import type { ThreadStatus, ThreadTurn } from "@scuttle/contracts";
import { visibleConversationTurns } from "./conversationTurns.ts";

export const threadNotices = (input: {
  readonly submitError: string | null;
  readonly status: ThreadStatus;
  readonly turns: ReadonlyArray<Pick<ThreadTurn, "status" | "origin">>;
}): ReadonlyArray<string> => {
  const { submitError, status, turns } = input;
  const shownByTurn = visibleConversationTurns(turns.slice(-1)).at(0)?.status === "failed";
  const runError = status.kind === "error" && !shownByTurn ? status.message.trim() : "";
  const notices = [runError, submitError ?? ""].filter((text) => text !== "");
  return [...new Set(notices)];
};
