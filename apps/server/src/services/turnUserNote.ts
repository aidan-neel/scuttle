import type { ThreadTurn, TurnOrigin } from "@scuttle/contracts";
import { splitQuestionReply } from "@scuttle/shared/questionReply";

/** The note for the user in a settled bounce turn, which is otherwise hidden from them. */
export const userNoteOf = (
  turn: Pick<ThreadTurn, "status" | "assistantMessage"> & {
    readonly origin?: TurnOrigin | undefined;
  },
): Pick<ThreadTurn, "userNote"> => {
  if (turn.origin !== "bounce" || turn.status === "running") return {};
  const { userNote } = splitQuestionReply(turn.assistantMessage);
  return userNote === undefined ? {} : { userNote };
};
