import type { ThreadStatus } from "@scuttle/contracts";

export type ThreadRowCue = "running" | "needs-input" | "error" | "finished" | "idle";

export const threadRowCue = (status: ThreadStatus, unread: boolean): ThreadRowCue => {
  if (status.kind !== "idle") return status.kind;

  return unread ? "finished" : "idle";
};

export type ThreadTitleTone = "unread" | "active" | "quiet";

export const threadTitleTone = (
  status: ThreadStatus,
  flags: { readonly unread: boolean; readonly selected: boolean },
): ThreadTitleTone => {
  if (flags.unread) return "unread";
  if (flags.selected || status.kind === "running" || status.kind === "needs-input") return "active";

  return "quiet";
};
