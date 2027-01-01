import type { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type {
  CleanupWorktreesInput,
  CleanupWorktreesResult,
  ImportConductorInput,
  Project,
  RemoveWorktreeInput,
  StaleWorktree,
  WorktreeDiskReport,
  WorktreeDiskUsage,
  WorktreeInfo,
  WorktreeOverlapReport,
  WorktreeProjectConfig,
} from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { detectConductor } from "./conductorConfig.ts";
import { measureFolder } from "./diskUsage.ts";
import { canonicalPath, dropUntouchedBranch, runGit } from "./gitWorktree.ts";
import { INCLUDE_FILE } from "./includeFiles.ts";
import { type ActiveWorktree, findOverlaps } from "./mergeOverlap.ts";
import { listSlots, readSlot } from "./slotStore.ts";
import { DEFAULT_IDLE_DAYS, findStaleWorktrees } from "./staleWorktrees.ts";
import { conflict, invalid, type WorktreeServiceError } from "./worktreeError.ts";
import { readHooks, writeHooks } from "./worktreeHooks.ts";
import type { WorktreeFleetShape } from "./worktreeInputs.ts";
import { readCreatedBranch, threadsByWorktreePath } from "./worktreeSettings.ts";

const MAX_COMPARED = 16;

/** Work across all of a project's worktrees: slots, disk use, cleanup, overlaps and scripts. */
export const makeWorktreeFleet = (deps: {
  readonly db: Database;
  readonly requireProject: (id: ProjectId) => Effect.Effect<Project, WorktreeServiceError>;
  readonly requireRepoRoot: (project: Project) => Effect.Effect<string, WorktreeServiceError>;
  readonly listRegistered: (
    root: string,
  ) => Effect.Effect<ReadonlyArray<WorktreeInfo>, WorktreeServiceError>;
  readonly remove: (
    id: ProjectId,
    input: RemoveWorktreeInput,
  ) => Effect.Effect<void, WorktreeServiceError>;
  readonly saveSetupScript: (
    id: ProjectId,
    script: string,
  ) => Effect.Effect<unknown, WorktreeServiceError>;
}): WorktreeFleetShape => {
  const { db } = deps;

  const load = Effect.fn("WorktreeFleet.load")(function* (projectId: ProjectId) {
    const project = yield* deps.requireProject(projectId);
    const root = yield* deps.requireRepoRoot(project);
    return { project, root };
  });

  const loadWorktrees = Effect.fn("WorktreeFleet.loadWorktrees")(function* (projectId: ProjectId) {
    const { root } = yield* load(projectId);
    const [worktrees, threads] = yield* Effect.all([
      deps.listRegistered(root),
      threadsByWorktreePath(db),
    ]);
    return { root, worktrees, threads };
  });

  const projectSlots = Effect.fn("WorktreeService.projectSlots")(function* (projectId: ProjectId) {
    yield* deps.requireProject(projectId);
    return listSlots(db, projectId);
  });

  const diskUsage = Effect.fn("WorktreeService.diskUsage")(function* (projectId: ProjectId) {
    const { worktrees } = yield* loadWorktrees(projectId);
    const measured = yield* Effect.forEach(
      worktrees.filter((worktree) => !worktree.isBare),
      ({ path, branch, isMain }) =>
        measureFolder(path).pipe(
          Effect.map((bytes): WorktreeDiskUsage => ({
            path,
            branch,
            isMain,
            slot: readSlot(db, path)?.slot ?? null,
            bytes,
          })),
        ),
      { concurrency: 4 },
    );
    return {
      worktrees: measured,
      worktreeBytes: measured.reduce((sum, item) => sum + (item.isMain ? 0 : (item.bytes ?? 0)), 0),
    } satisfies WorktreeDiskReport;
  });

  const staleWorktrees = Effect.fn("WorktreeService.staleWorktrees")(function* (
    projectId: ProjectId,
    idleDays: number = DEFAULT_IDLE_DAYS,
  ) {
    const { worktrees, threads } = yield* loadWorktrees(projectId);
    return yield* findStaleWorktrees(db, worktrees, threads, idleDays);
  });

  const cleanupWorktrees = Effect.fn("WorktreeService.cleanupWorktrees")(function* (
    projectId: ProjectId,
    input: CleanupWorktreesInput,
  ) {
    const { root } = yield* load(projectId);
    const stale = yield* staleWorktrees(projectId, input.idleDays);
    const wanted = input.paths?.map(canonicalPath);
    const targets = stale.filter(
      ({ path }) => wanted === undefined || wanted.includes(canonicalPath(path)),
    );
    const stalePaths = new Set(stale.map(({ path }) => canonicalPath(path)));
    const notStale = (wanted ?? [])
      .filter((path) => !stalePaths.has(path))
      .map((path) => ({ path, reason: "In use, recently used, or not made by Scuttle." }));
    if (input.dryRun === true) return { dryRun: true, removed: targets, kept: notStale };

    const removed: StaleWorktree[] = [];
    const kept = [...notStale];
    for (const worktree of targets) {
      const created = readCreatedBranch(db, worktree.path);
      const failure = yield* deps.remove(projectId, { path: worktree.path }).pipe(
        Effect.as(null),
        Effect.catch((error) => Effect.succeed(error.message)),
      );
      if (failure !== null) {
        kept.push({ path: worktree.path, reason: failure });
        continue;
      }
      removed.push(worktree);
      if (created !== null) yield* dropUntouchedBranch(root, created);
    }
    yield* runGit(root, ["worktree", "prune"]);
    return { dryRun: false, removed, kept } satisfies CleanupWorktreesResult;
  });

  const overlaps = Effect.fn("WorktreeService.overlaps")(function* (projectId: ProjectId) {
    const { root, worktrees, threads } = yield* loadWorktrees(projectId);
    const active = worktrees
      .flatMap(({ path, branch, head, isMain, isBare }): ReadonlyArray<ActiveWorktree> => {
        if (isMain || isBare || head === null || !NodeFS.existsSync(path)) return [];
        const users = threads.get(canonicalPath(path)) ?? [];
        if (users.length === 0 && readSlot(db, path) === null) return [];
        return [{ path, branch, head, threads: users.map((thread) => thread.title) }];
      })
      .sort((a, b) => Number(b.threads.length > 0) - Number(a.threads.length > 0));
    const compared = active.slice(0, MAX_COMPARED);
    return {
      checked: compared.length,
      skipped: active.length - compared.length,
      overlaps: yield* findOverlaps(root, compared),
    } satisfies WorktreeOverlapReport;
  });

  const describeConfig = (project: Project, root: string): WorktreeProjectConfig => ({
    setupScript: project.worktreeSetupScript?.trim() || null,
    hooks: readHooks(db, project.id),
    hasWorktreeInclude: NodeFS.existsSync(NodePath.join(root, INCLUDE_FILE)),
    conductor: detectConductor(root),
  });

  const projectConfig = Effect.fn("WorktreeService.projectConfig")(function* (
    projectId: ProjectId,
  ) {
    const { project, root } = yield* load(projectId);
    return describeConfig(project, root);
  });

  const importConductor = Effect.fn("WorktreeService.importConductor")(function* (
    projectId: ProjectId,
    input: ImportConductorInput,
  ) {
    const { project, root } = yield* load(projectId);
    const { conductor, setupScript, hooks } = describeConfig(project, root);
    if (conductor.kind === "none")
      return yield* invalid(`${project.name} has no Conductor config.`);
    if (conductor.kind === "invalid") {
      return yield* invalid(`Could not read ${conductor.source}: ${conductor.message}`);
    }
    const { setup, run, runMode, archive } = conductor.config;
    const replaces = (current: string | null, next: string | null) =>
      current !== null && next !== null && current !== next;
    if (
      input.overwrite !== true &&
      (replaces(setupScript, setup) || replaces(hooks.run, run) || replaces(hooks.archive, archive))
    ) {
      return yield* conflict(
        `${project.name} already has other worktree scripts. Pass overwrite: true to replace them.`,
      );
    }
    if (setup !== null) yield* deps.saveSetupScript(projectId, setup);
    writeHooks(db, projectId, {
      run: run ?? hooks.run,
      runMode: run === null ? hooks.runMode : runMode,
      archive: archive ?? hooks.archive,
    });
    return yield* projectConfig(projectId);
  });

  return {
    projectSlots,
    diskUsage,
    staleWorktrees,
    cleanupWorktrees,
    overlaps,
    projectConfig,
    importConductor,
  };
};
