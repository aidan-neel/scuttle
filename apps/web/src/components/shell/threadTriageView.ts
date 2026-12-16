import type { CloudThread, OrganizeThreadInput, Thread } from "@scuttle/contracts";

export type TriageView = "active" | "snoozed" | "archived";

export const TRIAGE_VIEW_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "snoozed", label: "Snoozed" },
  { value: "archived", label: "Archived" },
] as const satisfies ReadonlyArray<{ value: TriageView; label: string }>;

// The server clears `snoozedUntil` when the snooze ends, so a set value always means snoozed now.
export const triageViewOf = (thread: Thread | CloudThread): TriageView => {
  if (thread.archivedAt != null) return "archived";
  return "snoozedUntil" in thread && thread.snoozedUntil !== undefined ? "snoozed" : "active";
};

/** The threads in one triage view, keeping the caller's order but floating pinned threads to the top. */
export const arrangeTriageView = <T extends Thread | CloudThread>(
  sorted: ReadonlyArray<T>,
  view: TriageView,
): ReadonlyArray<T> => {
  const inView = sorted.filter((thread) => triageViewOf(thread) === view);
  return [
    ...inView.filter((thread) => thread.pinnedAt != null),
    ...inView.filter((thread) => thread.pinnedAt == null),
  ];
};

export const toTriageView = (value: string): TriageView =>
  value === "snoozed" || value === "archived" ? value : "active";

export const EMPTY_VIEW_COPY: Record<TriageView, string> = {
  active: "No active threads in this project.",
  snoozed: "No snoozed threads.",
  archived: "No archived threads.",
};

/** The view a thread lands in once the server applies `input`, mirroring its triage rules. */
export const viewAfter = (thread: Thread, input: OrganizeThreadInput): TriageView => {
  switch (input.action) {
    case "pin":
      return "active";
    case "archive":
      return "archived";
    case "unarchive":
      return thread.snoozedUntil === undefined ? "active" : "snoozed";
    case "snooze":
      return thread.archivedAt === undefined ? "snoozed" : "archived";
    case "unsnooze":
      return thread.archivedAt === undefined ? "active" : "archived";
    default:
      return triageViewOf(thread);
  }
};
