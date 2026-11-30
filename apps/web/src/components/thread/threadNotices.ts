import type { ThreadStatus, ThreadTurn } from "@scuttle/contracts";

export const threadNotices = (input: {
  readonly submitError: string | null;
  readonly status: ThreadStatus;
  readonly lastTurn: Pick<ThreadTurn, "status"> | undefined;
}): ReadonlyArray<string> => {
  const { submitError, status, lastTurn } = input;
  const runError =
    status.kind === "error" && lastTurn?.status !== "failed" ? status.message.trim() : "";
  const notices = [runError, submitError ?? ""].filter((text) => text !== "");
  return [...new Set(notices)];
};
