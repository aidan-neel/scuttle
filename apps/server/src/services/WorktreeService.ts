import * as NodeFS from "node:fs";
import type {
  Project,
  RemoveWorktreeInput,
  UpdateWorktreeSettingsInput,
  WorktreeInfo,
  WorktreeSetupResult,
} from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";
import { sanitizeSlug } from "@scuttle/shared/worktreeSlug";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../config.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import { checkpointWorkSettled } from "./checkpointQueue.ts";
import * as ProjectService from "./ProjectService.ts";
import {
  addWorktree,
  canonicalPath,
  canonicalPathAsync,
  carryChangesInto,
  describeHead,
  dropUntouchedBranch,
  fromGitPath,
  isDirty,
  isValidBranchName,
  listChangedFiles,
  listLocalChanges,
  listWorktrees,
  makeDirtyStatusCache,
  readHeadSha,
  refExists,
  removeWorktree,
  runGit,
  runSetupScript,
  type WorktreeCheckout,
} from "./worktree/gitWorktree.ts";
import { findRestoreBlocker } from "./worktree/restoreBlocker.ts";
import {
  resolveRequestedStart,
  resolveStartPoint,
  type StartPoint,
} from "./worktree/startPoint.ts";
import {
  describeBranchConflict,
  findBranchConflict,
  listLocalBranches,
  pickFreeName,
} from "./worktree/worktreeNames.ts";
import type {
  WorktreeServiceShape,
  ProvisionWorktreeInput,
  RestoreTarget,
  RestoreWorktreeInput,
} from "./worktree/worktreeInputs.ts";
import {
  forgetOwnedWorktree,
  isOwnedWorktree,
  readWorktreeSettings,
  readCreatedBranch,
  recordOwnedWorktree,
  removeEmptyWorktreeFolder,
  threadsByWorktreePath,
  threadsUsingWorktree,
  validateWorktreeSettingsInput,
  writeWorktreeSettings,
} from "./worktree/worktreeSettings.ts";

export class WorktreeServiceError extends Schema.TaggedError<WorktreeServiceError>()(
  "WorktreeServiceError",
  {
    reason: Schema.Literals(["invalid", "not-found", "conflict"]),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }

  get httpStatus(): number {
    return this.reason === "not-found" ? 404 : this.reason === "conflict" ? 409 : 400;
  }
}

export class WorktreeService extends Context.Service<WorktreeService, WorktreeServiceShape>()(
  "scuttle/server/WorktreeService",
) {}

const invalid = (detail: string) => new WorktreeServiceError({ reason: "invalid", detail });
const conflict = (detail: string) => new WorktreeServiceError({ reason: "conflict", detail });

const make = Effect.gen(function* () {
  const setupResults = new Map<string, WorktreeSetupResult>();
  const { db } = yield* Sqlite.SqliteDatabase;
  const config = yield* ServerConfig.ServerConfig;
  const projects = yield* ProjectService.ProjectService;
  const dirtyStatus = yield* makeDirtyStatusCache;

  const getSettings = () => Effect.sync(() => readWorktreeSettings(db, config.worktreeRoot));

  const removeEmptyFolder = (worktreePath: string) =>
    removeEmptyWorktreeFolder(
      worktreePath,
      readWorktreeSettings(db, config.worktreeRoot).worktreeRoot,
    );

  const updateSettings = Effect.fn("WorktreeService.updateSettings")(function* (
    input: UpdateWorktreeSettingsInput,
  ) {
    const checked = validateWorktreeSettingsInput(input);
    if (!checked.ok) return yield* invalid(checked.error);
    writeWorktreeSettings(db, input, checked.root);
    return readWorktreeSettings(db, config.worktreeRoot);
  });

  const requireRepoRoot = Effect.fn("WorktreeService.requireRepoRoot")(function* (
    project: Project,
  ) {
    const topLevel = yield* runGit(project.path, ["rev-parse", "--show-toplevel"]);
    if (topLevel.exitCode !== 0) return yield* invalid(`${project.path} is not a Git repository.`);
    return fromGitPath(topLevel.stdout.trim()) || project.path;
  });

  const registeredWorktrees = (root: string) => listWorktrees(root).pipe(Effect.mapError(invalid));

  const discardCreated = Effect.fn("WorktreeService.discardCreated")(function* (
    root: string,
    worktreePath: string,
    checkout: WorktreeCheckout,
  ) {
    yield* removeWorktree(root, worktreePath, true).pipe(Effect.ignore);
    if (checkout.kind === "new-branch") {
      forgetOwnedWorktree(db, worktreePath);
      yield* runGit(root, ["branch", "-D", "--", checkout.branch]);
    }
    setupResults.delete(canonicalPath(worktreePath));
    yield* removeEmptyFolder(worktreePath);
  });

  const createWorktree = Effect.fn("WorktreeService.createWorktree")(function* (input: {
    readonly root: string;
    readonly project: Project;
    readonly worktreePath: string;
    readonly checkout: WorktreeCheckout;
    readonly start: StartPoint;
    readonly carryChangesLabel: string | null;
    readonly runSetupScript: boolean;
  }) {
    const { root, worktreePath, checkout } = input;
    dirtyStatus.forget(worktreePath);
    const discard = discardCreated(root, worktreePath, checkout);
    yield* addWorktree({ repoRoot: root, path: worktreePath, checkout, onCancel: discard }).pipe(
      Effect.mapError(invalid),
    );
    let carriedChanges = false;
    // Once local changes move in, the worktree is their only copy, so a later failure keeps it.
    // The move and the flag that records it can't be split by an interruption.
    const finish = Effect.gen(function* () {
      if (input.carryChangesLabel !== null) {
        yield* checkpointWorkSettled({ cwd: root });
        yield* carryChangesInto({
          sourceRoot: root,
          worktreePath,
          branch: checkout.branch,
          label: input.carryChangesLabel,
        }).pipe(
          Effect.tap((carried) => Effect.sync(() => (carriedChanges = carried))),
          Effect.uninterruptible,
          Effect.mapError(conflict),
        );
      }
      if (checkout.kind === "new-branch") {
        const startSha = yield* readHeadSha(worktreePath);
        recordOwnedWorktree(db, worktreePath, input.project.id, {
          branch: checkout.branch,
          startSha,
        });
      }
      const script = input.project.worktreeSetupScript?.trim() ?? "";
      const setup =
        script.length > 0 && input.runSetupScript
          ? yield* runSetupScript({ projectRoot: input.project.path, worktreePath, script })
          : undefined;
      if (setup !== undefined) setupResults.set(canonicalPath(worktreePath), setup);
      return {
        worktreePath,
        branch: checkout.branch,
        startedFromOrigin: input.start.fromOrigin,
        carriedChanges,
        ...(setup !== undefined ? { setup } : {}),
      };
    });
    return yield* finish.pipe(
      Effect.onExit((exit) => (Exit.isSuccess(exit) || carriedChanges ? Effect.void : discard)),
    );
  });

  const requireNewBranch = Effect.fn("WorktreeService.requireNewBranch")(function* (
    root: string,
    branch: string,
    localBranches: ReadonlyArray<string>,
  ) {
    const taken = findBranchConflict(localBranches, branch);
    if (taken === null) return;
    const worktrees = yield* registeredWorktrees(root);
    const holder = worktrees.find((wt) => wt.branch === taken);
    return yield* conflict(describeBranchConflict(branch, taken, holder?.path));
  });

  const resolveStart = Effect.fn("WorktreeService.resolveStart")(function* (
    root: string,
    input: ProvisionWorktreeInput,
    startFromOriginDefault: boolean,
  ) {
    if (input.carryChanges) return { ref: "HEAD", fromOrigin: false };
    if (input.baseRef === undefined && input.requireBase) {
      return yield* resolveRequestedStart({
        repoRoot: root,
        branch: input.baseBranch,
        startFromOrigin: input.startFromOrigin ?? startFromOriginDefault,
      }).pipe(Effect.mapError((error) => invalid(error.message)));
    }
    if (input.baseRef === undefined) {
      return yield* resolveStartPoint({
        repoRoot: root,
        baseBranch: input.baseBranch,
        startFromOrigin: input.startFromOrigin ?? startFromOriginDefault,
      });
    }
    if (!(yield* refExists(root, input.baseRef))) {
      return yield* invalid(
        `Base ref "${input.baseRef}" was not found in ${input.project.name}. Fetch it or pick another base.`,
      );
    }
    return { ref: input.baseRef, fromOrigin: false };
  });

  const checkBase = Effect.fn("WorktreeService.checkBase")(function* (
    project: Project,
    branch: string,
  ) {
    const repoRoot = yield* requireRepoRoot(project);
    if (yield* refExists(repoRoot, `refs/heads/${branch}`)) return;
    const { startFromOrigin } = readWorktreeSettings(db, config.worktreeRoot);
    yield* resolveRequestedStart({ repoRoot, branch, startFromOrigin }).pipe(
      Effect.mapError((error) => invalid(error.message)),
    );
  });

  const plan = Effect.fn("WorktreeService.plan")(function* (
    input: ProvisionWorktreeInput,
    root: string,
    localBranches: ReadonlyArray<string>,
  ) {
    const settings = readWorktreeSettings(db, config.worktreeRoot);
    const requestedBranch = input.branch?.trim() || undefined;
    if (requestedBranch !== undefined) {
      yield* requireNewBranch(root, requestedBranch, localBranches);
    }
    const shortId = input.threadId.slice(0, 6).toLowerCase();
    const { branch, worktreePath } = pickFreeName({
      root,
      settings,
      leaf: `${sanitizeSlug(requestedBranch ?? input.titleHint)}-${shortId}`,
      requestedBranch,
      localBranches,
    });
    const validateBranch = Effect.gen(function* () {
      if (!(yield* isValidBranchName(root, branch))) {
        return yield* invalid(`"${branch}" is not a valid branch name.`);
      }
    });
    if (requestedBranch) yield* validateBranch;
    if (NodeFS.existsSync(worktreePath)) {
      return yield* conflict(`Worktree path already exists: ${worktreePath}`);
    }

    const checkout = Effect.gen(function* () {
      if (!requestedBranch) yield* validateBranch;
      const start = yield* resolveStart(root, input, settings.startFromOrigin);
      return yield* createWorktree({
        root,
        project: input.project,
        worktreePath,
        checkout: { kind: "new-branch", branch, startPoint: start.ref },
        start,
        carryChangesLabel: input.carryChanges ? `scuttle handoff ${input.threadId}` : null,
        runSetupScript: input.runSetupScript !== false,
      });
    });
    return { branch, worktreePath, checkout };
  });

  const planWorker = Effect.fn("WorktreeService.planWorker")(function* (
    input: ProvisionWorktreeInput,
  ) {
    const [head, branches] = yield* Effect.all(
      [
        runGit(input.project.path, ["rev-parse", "--show-toplevel", "--verify", "HEAD"]),
        listLocalBranches(input.project.path),
      ],
      { concurrency: "unbounded" },
    );
    if (head.timedOut || head.exitCode === 127)
      return yield* invalid("Could not check the worker repository.");
    if (head.exitCode !== 0) return null;
    const root = fromGitPath(head.stdout.trim().split(/\r?\n/)[0] ?? "") || input.project.path;
    return yield* plan(input, root, branches);
  });

  const provision = Effect.fn("WorktreeService.provision")(function* (
    input: ProvisionWorktreeInput,
  ) {
    const root = yield* requireRepoRoot(input.project);
    const hasCommit = yield* runGit(root, ["rev-parse", "--verify", "HEAD"]);
    if (hasCommit.exitCode !== 0) {
      return yield* invalid(
        "Repository has no commits yet. Make an initial commit or run locally.",
      );
    }
    const planned = yield* plan(input, root, yield* listLocalBranches(root));
    return yield* planned.checkout;
  });

  const restoreBlocker = (repoRoot: string, target: RestoreTarget) =>
    findRestoreBlocker({
      db,
      repoRoot,
      managedRoot: readWorktreeSettings(db, config.worktreeRoot).worktreeRoot,
      ...target,
    });

  const restorable = Effect.fn("WorktreeService.restorable")(function* (
    project: Project,
    worktreePath: string,
    branch: string,
  ) {
    const topLevel = yield* runGit(project.path, ["rev-parse", "--show-toplevel"]);
    if (topLevel.exitCode !== 0) return false;
    const root = fromGitPath(topLevel.stdout.trim()) || project.path;
    return (yield* restoreBlocker(root, { worktreePath, branch })) === null;
  });

  const restore = Effect.fn("WorktreeService.restore")(function* (input: RestoreWorktreeInput) {
    const { worktreePath, branch } = input;
    const root = yield* requireRepoRoot(input.project);
    const blocker = yield* restoreBlocker(root, input);
    if (blocker !== null) return yield* conflict(blocker);
    yield* runGit(root, ["worktree", "prune"]);
    return yield* createWorktree({
      root,
      project: input.project,
      worktreePath,
      checkout: { kind: "existing-branch", branch },
      start: { ref: branch, fromOrigin: false },
      carryChangesLabel: null,
      runSetupScript: input.runSetupScript,
    });
  });

  const resolveAttached = Effect.fn("WorktreeService.resolveAttached")(function* (
    project: Project,
    path: string,
  ) {
    const target = canonicalPath(path);
    const worktrees = yield* registeredWorktrees(yield* requireRepoRoot(project));
    const match = worktrees.find((wt) => canonicalPath(wt.path) === target);
    if (match === undefined) {
      return yield* invalid(`${path} is not a registered Git worktree of ${project.name}.`);
    }
    if (match.isMain || match.isBare) {
      return yield* invalid(
        `${path} is the main checkout of ${project.name}. Use the local runtime instead.`,
      );
    }
    if (!NodeFS.existsSync(match.path)) {
      return yield* invalid(`Worktree ${path} is missing on disk. Run \`git worktree prune\`.`);
    }
    return { path: match.path, branch: match.branch ?? match.head ?? "HEAD" };
  });

  const requireProject = (projectId: ProjectId) =>
    projects
      .get(projectId)
      .pipe(
        Effect.mapError(
          (err) => new WorktreeServiceError({ reason: "not-found", detail: err.message }),
        ),
      );

  const listProjectWorktrees = Effect.fn("WorktreeService.listProjectWorktrees")(function* (
    projectId: ProjectId,
  ) {
    const root = yield* requireRepoRoot(yield* requireProject(projectId));
    const listed = yield* dirtyStatus.annotate(root, yield* registeredWorktrees(root));
    const usersByPath = yield* threadsByWorktreePath(db);
    const canonicalPaths = yield* Effect.forEach(listed, (wt) => canonicalPathAsync(wt.path), {
      concurrency: 16,
    });
    return listed.map((wt, index): WorktreeInfo => {
      const path = canonicalPaths[index] ?? wt.path;
      const users = wt.isMain ? [] : (usersByPath.get(path) ?? []);
      return users.length > 0 ? { ...wt, usedBy: users.map((t) => t.title) } : wt;
    });
  });

  const removeProjectWorktree = Effect.fn("WorktreeService.removeProjectWorktree")(function* (
    projectId: ProjectId,
    input: RemoveWorktreeInput,
  ) {
    const project = yield* requireProject(projectId);
    const root = yield* requireRepoRoot(project);
    const target = canonicalPath(input.path);
    const worktrees = yield* registeredWorktrees(root);
    const match = worktrees.find((wt) => canonicalPath(wt.path) === target);
    if (match === undefined) {
      return yield* new WorktreeServiceError({
        reason: "not-found",
        detail: `${input.path} is not a registered Git worktree of ${project.name}.`,
      });
    }
    if (match.isMain) return yield* invalid("Refusing to remove the main checkout.");
    const users = threadsUsingWorktree(db, match.path);
    if (users.length > 0) {
      const titles = users.map((t) => `"${t.title}"`).join(", ");
      return yield* conflict(
        `Worktree is used by thread ${titles}. Delete those threads or move them to local first.`,
      );
    }
    if (input.force !== true && (yield* dirtyStatus.checkNow(match))) {
      return yield* conflict(
        `Worktree ${match.path} has uncommitted changes. Commit them or pass force: true to discard.`,
      );
    }
    const owned = isOwnedWorktree(db, match.path);
    yield* checkpointWorkSettled({ cwd: match.path });
    yield* removeWorktree(root, match.path, input.force === true).pipe(Effect.mapError(invalid));
    forgetOwnedWorktree(db, match.path);
    setupResults.delete(canonicalPath(match.path));
    if (owned) yield* removeEmptyFolder(match.path);
  });

  const ownedByThread = (worktreePath: string, threadId: string) =>
    isOwnedWorktree(db, worktreePath) &&
    threadsUsingWorktree(db, worktreePath, threadId).length === 0;

  const release = Effect.fn("WorktreeService.release")(function* (
    projectPath: string,
    worktreePath: string,
    threadId: string,
    options: { readonly discardChanges: boolean },
  ) {
    if (!ownedByThread(worktreePath, threadId)) return;
    yield* checkpointWorkSettled({ cwd: worktreePath });
    const keep =
      !options.discardChanges && NodeFS.existsSync(worktreePath) && (yield* isDirty(worktreePath));
    if (keep) {
      yield* Effect.logInfo("Kept a released worktree that has uncommitted changes", {
        worktreePath,
      });
      return;
    }

    const created = readCreatedBranch(db, worktreePath);
    yield* removeWorktree(projectPath, worktreePath, true).pipe(Effect.ignore);
    forgetOwnedWorktree(db, worktreePath);
    setupResults.delete(canonicalPath(worktreePath));
    yield* removeEmptyFolder(worktreePath);
    if (created !== null) {
      yield* dropUntouchedBranch(projectPath, created).pipe(Effect.ignore);
    }
  });

  return WorktreeService.of({
    getSettings,
    updateSettings,
    planWorker,
    checkBase,
    provision,
    restore,
    restorable,
    resolveAttached,
    listProjectWorktrees,
    removeProjectWorktree,
    ownedByThread,
    release,
    localChanges: listLocalChanges,
    describeHead,
    changedFiles: listChangedFiles,
    setupResult: (worktreePath) => setupResults.get(canonicalPath(worktreePath)),
  });
});

export const layer = Layer.effect(WorktreeService, make);
