import {
  describeApiError,
  resourceValue,
  type ScuttleCaptainApi,
  type ScuttleDriveApi,
  type WorkspaceTarget,
} from "@scuttle/client-runtime";
import type {
  CaptainGoal,
  CaptainSwarm,
  DriveEntry,
  DriveFileContent,
  DriveRevision,
  DriveScope,
  ServerPushEvent,
  SubagentRun,
  TurnMessageVersion,
} from "@scuttle/contracts";
import { GoalId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { useEffect } from "react";
import { subscribePlatformEvents } from "@/lib/platformEvents.ts";
import {
  createResourceCache,
  refetchLoaded,
  type ResourceCache,
  useResource,
  useResourceEntries,
} from "@/lib/resourceCache.ts";
import { perWorkspace, useWorkspaceTarget } from "@/lib/workspaceScope.ts";
import { captainApi, driveApi, useCaptainMutation } from "./api.ts";
import type { PaneLoad } from "./workspace/PaneNotice.tsx";

export type GoalDetail = Awaited<ReturnType<ScuttleCaptainApi["getGoal"]>>;

/** One Drive: a scope and the project or Captain it belongs to. */
export interface DriveRef {
  readonly scope: DriveScope;
  readonly id: string;
}

const DRIVE_FRESH_MS = 30_000;
const MAX_DRIVE_DEPTH = 6;

const driveKey = ({ scope, id }: DriveRef) => `${scope}/${scope === "global" ? "" : id}`;
const SEPARATOR = "\n";
const fileKey = (drive: DriveRef, path: string) => `${driveKey(drive)}${SEPARATOR}${path}`;

const parseDriveKey = (key: string): DriveRef => {
  const slash = key.indexOf("/");
  const scope = key.slice(0, slash);
  const id = key.slice(slash + 1);
  if (scope === "global" || scope === "project" || scope === "captain" || scope === "automation") {
    return { scope, id };
  }
  throw new Error("Unknown Drive.");
};

/** Older servers ignore the recursive flag and return one folder at a time. */
const listTree = async (
  api: Pick<ScuttleDriveApi, "listEntries" | "listTree">,
  drive: DriveRef,
  folder?: string,
  depth = 0,
): Promise<ReadonlyArray<DriveEntry>> => {
  const entries =
    folder === undefined
      ? await api.listTree(drive.scope, drive.id)
      : await api.listEntries(drive.scope, drive.id, folder);
  if ("tree" in entries) return entries.tree;
  if (depth >= MAX_DRIVE_DEPTH) return entries;
  const nested = await Promise.all(
    entries
      .filter(({ kind }) => kind === "dir")
      .map(({ path }) => listTree(api, drive, path, depth + 1)),
  );
  return [...entries, ...nested.flat()];
};

const workFor = perWorkspace((target: WorkspaceTarget) => {
  const cache = <V>(
    fetch: (api: ScuttleCaptainApi, key: string) => Promise<V>,
    failure: string,
  ): ResourceCache<V> =>
    createResourceCache<V>({
      fetch: async (key) => fetch(await captainApi(target), key),
      describeError: (error) => describeApiError(error, failure),
    });
  const driveCache = <V>(
    fetch: (api: ScuttleDriveApi, key: string) => Promise<V>,
    failure: string,
  ): ResourceCache<V> =>
    createResourceCache<V>({
      fetch: async (key) => fetch(await driveApi(target), key),
      describeError: (error) => describeApiError(error, failure),
    });

  const goals = cache<ReadonlyArray<CaptainGoal>>(
    (api, key) => api.listGoals(ThreadId.make(key)),
    "Could not load goals.",
  );
  const goalDetail = cache<GoalDetail>(
    (api, key) => api.getGoal(GoalId.make(key)),
    "Could not load this goal.",
  );
  const swarms = cache<ReadonlyArray<CaptainSwarm>>(
    (api, key) => api.listSwarms(ThreadId.make(key)),
    "Could not load swarms.",
  );
  const subagents = cache<ReadonlyArray<SubagentRun>>(
    (api, key) => api.listSubagents(ThreadId.make(key)),
    "Could not load subagents.",
  );
  const versions = cache<ReadonlyArray<TurnMessageVersion>>(
    (api, key) => api.listMessageVersions(TurnId.make(key)),
    "Could not load versions.",
  );
  const driveEntries = driveCache<ReadonlyArray<DriveEntry>>(
    (api, key) => listTree(api, parseDriveKey(key)),
    "Could not load Drive.",
  );
  const driveRevisions = driveCache<ReadonlyArray<DriveRevision>>((api, key) => {
    const { scope, id } = parseDriveKey(key);
    return api.listRevisions(scope, id);
  }, "Could not load history.");
  const driveFiles = driveCache<DriveFileContent>((api, key) => {
    const split = key.indexOf(SEPARATOR);
    const { scope, id } = parseDriveKey(key.slice(0, split));
    return api.readFile(scope, id, key.slice(split + 1));
  }, "Could not open this file.");

  const refreshDrive = (drive: DriveRef) => {
    const key = driveKey(drive);
    refetchLoaded(driveEntries, key);
    refetchLoaded(driveRevisions, key);
    for (const file of driveFiles.entries().keys()) {
      if (file.startsWith(`${key}${SEPARATOR}`)) refetchLoaded(driveFiles, file);
    }
  };
  const refreshGoals = (threadId: string) => {
    refetchLoaded(goals, threadId);
    for (const [key, entry] of goalDetail.entries()) {
      const owner = resourceValue(entry)?.goal.threadId;
      if (owner === undefined || owner === threadId) refetchLoaded(goalDetail, key);
    }
  };

  subscribePlatformEvents((event: ServerPushEvent) => {
    switch (event.kind) {
      case "goals.changed":
        return refreshGoals(event.threadId);
      case "swarms.changed":
        return refetchLoaded(swarms, event.threadId);
      case "subagents.changed":
        return refetchLoaded(subagents, event.threadId);
      case "drive.changed":
        return refreshDrive({ scope: event.scope, id: event.scopeId });
      default:
        return undefined;
    }
  }, target);

  return {
    goals,
    goalDetail,
    swarms,
    subagents,
    versions,
    driveEntries,
    driveRevisions,
    driveFiles,
    refreshDrive,
    refreshGoals,
  };
});

const useWork = () => workFor(useWorkspaceTarget());

/** A cache entry as a pane shows it: the last value wins over an error from a later refresh. */
function useLoad<V>(
  cache: ResourceCache<V>,
  key: string | null,
  enabled = true,
  staleMs?: number,
): PaneLoad<V> {
  const resource = useResource(cache, key, {
    enabled,
    ...(staleMs === undefined ? {} : { staleMs }),
  });
  const value = resourceValue(resource);
  if (value !== undefined) return { kind: "ready", value };
  if (resource.kind !== "failed" || key === null) return { kind: "loading" };
  return { kind: "failed", onRetry: () => cache.refresh(key) };
}

export const useCaptainGoals = (threadId: ThreadId | null) => useLoad(useWork().goals, threadId);

export const useGoalDetail = (goalId: string | null) => useLoad(useWork().goalDetail, goalId);

/** Details for several goals at once. A goal is missing until its request answers. */
export function useGoalDetails(goalIds: ReadonlyArray<string>): ReadonlyMap<string, GoalDetail> {
  const { goalDetail } = useWork();
  const joined = goalIds.join(" ");

  useEffect(() => {
    for (const id of joined.split(" ")) if (id !== "") goalDetail.ensure(id);
  }, [goalDetail, joined]);

  const loaded = [...useResourceEntries(goalDetail)].flatMap(([id, entry]) => {
    const value = resourceValue(entry);
    return value === undefined ? [] : [[id, value] as const];
  });
  return new Map(loaded);
}

export const useCaptainSwarms = (threadId: ThreadId | null) => useLoad(useWork().swarms, threadId);

export const useSubagentRuns = (threadId: ThreadId | null) =>
  useLoad(useWork().subagents, threadId);

/** Saved versions of one message. `enabled` holds the request back until someone looks. */
export const useMessageVersions = (turnId: TurnId, enabled: boolean) =>
  useLoad(useWork().versions, turnId, enabled);

export function useRefreshMessageVersions() {
  const { versions } = useWork();
  return (turnId: TurnId) => versions.refresh(turnId);
}

export const useDriveEntries = (drive: DriveRef | null) =>
  useLoad(useWork().driveEntries, drive && driveKey(drive), true, DRIVE_FRESH_MS);

export const useDriveRevisions = (drive: DriveRef | null) =>
  useLoad(useWork().driveRevisions, drive && driveKey(drive), true, DRIVE_FRESH_MS);

export const useDriveFile = (drive: DriveRef | null, path: string | null) =>
  useLoad(
    useWork().driveFiles,
    drive === null || path === null ? null : fileKey(drive, path),
    true,
    DRIVE_FRESH_MS,
  );

/** Runs one Drive API call, then refetches that Drive. */
export function useDriveMutation(drive: DriveRef | null) {
  const target = useWorkspaceTarget();
  const { refreshDrive } = workFor(target);
  return async <A>(run: (api: ScuttleDriveApi) => Promise<A>): Promise<A> => {
    const result = await run(await driveApi(target));
    if (drive !== null) refreshDrive(drive);
    return result;
  };
}

/** Runs one Captain API call, then refetches the asks, goals and swarms it can have changed. */
export function useWorkMutation(threadId: ThreadId) {
  const { refreshGoals, swarms } = useWork();
  const mutate = useCaptainMutation();
  return async <A>(run: (api: ScuttleCaptainApi) => Promise<A>): Promise<A> => {
    const result = await mutate(run);
    refreshGoals(threadId);
    refetchLoaded(swarms, threadId);
    return result;
  };
}
