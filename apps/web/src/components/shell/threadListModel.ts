import {
  type CloudThread,
  type OrganizeThreadInput,
  type Project,
  SCRATCH_PROJECT_NAME,
  type UpdateCloudThreadRequest,
} from "@scuttle/contracts";
import { compareIsoAsc, compareIsoDesc } from "@/lib/collections.ts";
import { threadProjectMark } from "@/lib/scratchProjects.ts";
import type { UnifiedThreadRow } from "@/lib/useFleetThreads.ts";
import { isCloudThread, type ThreadSubject } from "./ThreadRowMenu.tsx";
import { type TriageView, triageViewOf, viewAfter } from "./threadTriageView.ts";

export type ThreadSort = "recent" | "oldest";

export const sortRows = (rows: readonly UnifiedThreadRow[], sort: ThreadSort) =>
  rows.toSorted((a, b) =>
    sort === "oldest"
      ? compareIsoAsc(a.thread.updatedAt, b.thread.updatedAt)
      : compareIsoDesc(a.thread.updatedAt, b.thread.updatedAt),
  );

export const arrangeRows = (rows: readonly UnifiedThreadRow[], view: TriageView) => {
  const inView = rows.filter((row) => triageViewOf(row.thread) === view);
  return [
    ...inView.filter((row) => row.thread.pinnedAt != null),
    ...inView.filter((row) => row.thread.pinnedAt == null),
  ];
};

export const cloudPatch = (
  input: OrganizeThreadInput,
  now: string,
): UpdateCloudThreadRequest | null => {
  switch (input.action) {
    case "pin":
      return { pinnedAt: now };
    case "unpin":
      return { pinnedAt: null };
    case "archive":
      return { archivedAt: now };
    case "unarchive":
      return { archivedAt: null };
    case "mark_unread":
      return { unreadAt: now };
    case "mark_read":
      return { unreadAt: null };
    case "settle":
      return { settledAt: now };
    case "unsettle":
      return { settledAt: null };
    case "snooze":
    case "unsnooze":
      return null;
  }
};

const cloudViewAfter = (thread: CloudThread, input: OrganizeThreadInput): TriageView => {
  switch (input.action) {
    case "pin":
    case "unsettle":
    case "unarchive":
      return "active";
    case "archive":
      return "archived";
    default:
      return triageViewOf(thread);
  }
};

export const viewAfterSubject = (thread: ThreadSubject, input: OrganizeThreadInput): TriageView =>
  isCloudThread(thread) ? cloudViewAfter(thread, input) : viewAfter(thread, input);

/** The mark for a row's project. Another machine's project may be missing from the list here. */
export const rowProjectMark = (
  projects: ReadonlyArray<Project>,
  row: UnifiedThreadRow,
): Pick<Project, "name" | "isScratch"> =>
  row.kind === "live" && projects.some((project) => project.id === row.thread.projectId)
    ? threadProjectMark(projects, row.thread)
    : {
        name: row.thread.projectName,
        isScratch: row.thread.projectName === SCRATCH_PROJECT_NAME,
      };
