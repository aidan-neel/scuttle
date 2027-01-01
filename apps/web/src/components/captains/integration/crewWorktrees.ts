import { resourceValue } from "@scuttle/client-runtime";
import type { Thread, WorktreeOverlapReport } from "@scuttle/contracts";
import { worktreeFolder } from "@/components/reviews/reviewThread.ts";
import { slotFor } from "@/components/work/workFacts.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { crewOf } from "../sidebar/sidebarModel.ts";
import { type CrewLook, crewLook } from "../stream/crewLook.ts";
import type { MergeOverlap, ServiceSlot } from "../swarms/index.ts";
import { useWorktreeSlots } from "./worktreeResources.ts";

export interface CrewWorktree {
  readonly thread: Thread;
  readonly look: CrewLook;
}

/** This thread's folder and its Crew's, in the order the Crew's marks use. */
export const crewWorktrees = (
  threads: ReadonlyArray<Thread>,
  thread: Thread,
): ReadonlyArray<CrewWorktree> => {
  const crew = crewOf(threads, thread.id).map((member, place) => ({
    thread: member,
    look: crewLook(place),
  }));
  return [...crew, { thread, look: crewLook(crew.length) }];
};

export function useCrewSlots(thread: Thread): ReadonlyArray<ServiceSlot> {
  const threads = useWorkspaceSelector((state) => state.threads);
  const slots = resourceValue(useWorktreeSlots(thread.projectId)) ?? [];
  const rows = crewWorktrees(threads, thread).flatMap(({ thread: owner, look }) => {
    const held = slotFor(owner, slots);
    return held === null
      ? []
      : [{ slot: held.slot, port: held.ports[0], look, branch: owner.branch ?? owner.title }];
  });
  // Threads can share one folder, and a folder has one slot.
  return [...new Map(rows.map((row) => [row.slot, { ...row, health: null }])).values()].toSorted(
    (a, b) => a.slot - b.slot,
  );
}

/** Files that two of these folders both change, each with who changes it. */
export const mergeOverlaps = (
  report: WorktreeOverlapReport,
  worktrees: ReadonlyArray<CrewWorktree>,
): ReadonlyArray<MergeOverlap> => {
  const byFolder = new Map(
    worktrees.toReversed().map((worktree) => [worktreeFolder(worktree.thread), worktree]),
  );
  const files = new Map<string, Map<string, CrewLook>>();
  for (const { left, right, files: shared } of report.overlaps) {
    const sides = [byFolder.get(left.path), byFolder.get(right.path)].flatMap((side) =>
      side === undefined ? [] : [side],
    );
    if (sides.length < 2) continue;
    for (const { path, status } of shared) {
      if (status === "merges") continue;
      const crew = files.get(path) ?? new Map<string, CrewLook>();
      for (const { thread, look } of sides) crew.set(thread.title, look);
      files.set(path, crew);
    }
  }
  return [...files].map(([path, crew]) => ({
    path,
    crew: [...crew].map(([name, look]) => ({ name, look })),
  }));
};
