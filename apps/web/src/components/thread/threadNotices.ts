import type { Thread, ThreadTurn } from "@scuttle/contracts";
import { visibleConversationTurns } from "./conversationTurns.ts";

export const threadNotices = (input: {
  readonly submitError: string | null;
  readonly thread: Pick<Thread, "status" | "pendingEnvironmentMove">;
  readonly turns: ReadonlyArray<Pick<ThreadTurn, "status" | "origin" | "userNote">>;
}): ReadonlyArray<string> => {
  const { submitError, turns } = input;
  const { status, pendingEnvironmentMove } = input.thread;
  // A run that fails reports the thread's error a moment before its turn settles as failed, and
  // that turn shows the error itself.
  const last = visibleConversationTurns(turns.slice(-1)).at(0)?.status;
  const shownByTurn = last === "failed" || last === "running";
  const shownByMove = status.kind === "error" && status.message === pendingEnvironmentMove?.failure;
  const runError =
    status.kind === "error" && !shownByTurn && !shownByMove ? status.message.trim() : "";
  const notices = [runError, submitError ?? ""].filter((text) => text !== "");
  return [...new Set(notices)];
};
