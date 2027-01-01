import { describeApiError, readWorktreeSlots } from "@scuttle/client-runtime";
import { WorktreeOverlapReport, type WorktreeSlot } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { createResourceCache, useResource } from "@/lib/resourceCache.ts";
import { perWorkspace, targetBaseUrl, useWorkspaceTarget } from "@/lib/workspaceScope.ts";

const REFRESH_MS = 30_000;
const decodeOverlaps = Schema.decodeUnknownSync(WorktreeOverlapReport);

const slotsFor = perWorkspace((target) =>
  createResourceCache<ReadonlyArray<WorktreeSlot>>({
    fetch: async (projectId) => readWorktreeSlots(projectId, await targetBaseUrl(target)),
    describeError: (error) => describeApiError(error, "Could not load worktrees."),
  }),
);

const overlapsFor = perWorkspace((target) =>
  createResourceCache<WorktreeOverlapReport>({
    fetch: async (projectId) => {
      const path = `/api/projects/${encodeURIComponent(projectId)}/worktrees/overlaps`;
      const response = await fetch(`${await targetBaseUrl(target)}${path}`);
      if (!response.ok) throw new Error("Could not check for overlaps.");
      return decodeOverlaps(await response.json());
    },
    describeError: (error) => describeApiError(error, "Could not check for overlaps."),
  }),
);

export const useWorktreeSlots = (projectId: string) =>
  useResource(slotsFor(useWorkspaceTarget()), projectId, { refreshMs: REFRESH_MS });

export const useWorktreeOverlaps = (projectId: string) =>
  useResource(overlapsFor(useWorkspaceTarget()), projectId, { refreshMs: REFRESH_MS });
