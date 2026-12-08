import type { CloudProject } from "@scuttle/contracts";
import type { ProjectSyncState, ProjectTombstone, SeenProject } from "./cloudStateStore.ts";

const MAX_TOMBSTONES = 200;

const MAX_SEEN = 1000;

const isLive = (project: CloudProject) => project.deletedAt == null;

const atOrAfter = (later: string | null | undefined, earlier: string) =>
  later != null && Date.parse(later) >= Date.parse(earlier);

/**
 * Picks what this machine sends to `POST /v1/projects/sync`. `local` holds this machine's
 * git-backed projects, each stamped with when it was added here. A local project is pushed only
 * when the cloud has never had it, or when it was added here after it was deleted, so a removal
 * on one machine never comes back from another.
 */
export const planProjectPush = (
  local: ReadonlyArray<CloudProject>,
  remote: ReadonlyArray<CloudProject>,
  state: ProjectSyncState,
): ReadonlyArray<CloudProject> => {
  const remoteById = new Map(remote.map((project) => [project.id, project]));
  const seenAt = new Map(state.seen.map((seen) => [seen.id, seen.at]));
  const tombstoneById = new Map(state.tombstones.map((tomb) => [tomb.project.id, tomb]));
  const push = new Map<string, CloudProject>();

  for (const tomb of state.tombstones) {
    const current = remoteById.get(tomb.project.id);
    const reAdded =
      current !== undefined &&
      isLive(current) &&
      !atOrAfter(tomb.project.deletedAt, current.updatedAt);
    if (tomb.pending && !reAdded) push.set(tomb.project.id, tomb.project);
  }

  for (const project of local) {
    const current = remoteById.get(project.id);
    if (current !== undefined && isLive(current)) continue;
    if (atOrAfter(current?.deletedAt, project.updatedAt)) continue;
    if (atOrAfter(tombstoneById.get(project.id)?.project.deletedAt, project.updatedAt)) continue;
    if (current === undefined && atOrAfter(seenAt.get(project.id), project.updatedAt)) continue;
    if (!push.has(project.id)) push.set(project.id, project);
  }

  return [...push.values()];
};

/** The live catalog after a sync, hiding anything this machine removed that the cloud still lists. */
export const liveCatalog = (
  projects: ReadonlyArray<CloudProject>,
  tombstones: ReadonlyArray<ProjectTombstone>,
): ReadonlyArray<CloudProject> => {
  const removed = new Map(tombstones.map((tomb) => [tomb.project.id, tomb.project.deletedAt]));

  return projects
    .filter((project) => isLive(project) && !atOrAfter(removed.get(project.id), project.updatedAt))
    .toSorted((a, b) => a.name.localeCompare(b.name));
};

/** Records a finished sync: what the cloud holds now, and which tombstones it has accepted. */
export const recordProjectSync = (
  state: ProjectSyncState,
  projects: ReadonlyArray<CloudProject>,
  pushed: ReadonlyArray<CloudProject>,
  syncedAt: string,
): ProjectSyncState => {
  const pushedIds = new Set(pushed.map((project) => project.id));
  const catalog = liveCatalog(projects, state.tombstones);
  const fresh: ReadonlyArray<SeenProject> = catalog.map((project) => ({
    id: project.id,
    at: syncedAt,
  }));
  const freshIds = new Set(fresh.map((seen) => seen.id));

  return {
    ...state,
    catalog,
    syncedAt,
    seen: [...fresh, ...state.seen.filter((seen) => !freshIds.has(seen.id))].slice(0, MAX_SEEN),
    tombstones: state.tombstones.map((tomb) =>
      pushedIds.has(tomb.project.id) ? { ...tomb, pending: false } : tomb,
    ),
  };
};

/** Adds a tombstone for a project this machine removed from the cloud. */
export const withTombstone = (
  state: ProjectSyncState,
  project: CloudProject,
  deletedAt: string,
  pending: boolean,
): ProjectSyncState => ({
  ...state,
  catalog: state.catalog.filter((entry) => entry.id !== project.id),
  tombstones: [
    { project: { ...project, deletedAt, updatedAt: deletedAt }, pending },
    ...state.tombstones.filter((tomb) => tomb.project.id !== project.id),
  ].slice(0, MAX_TOMBSTONES),
});

/** Forgets a tombstone once the project is deliberately added again. */
export const withoutTombstone = (state: ProjectSyncState, id: string): ProjectSyncState => ({
  ...state,
  tombstones: state.tombstones.filter((tomb) => tomb.project.id !== id),
});
