import * as NodeFS from "node:fs";
import type {
  Project,
  RemoveWorktreeInput,
  UpdateWorktreeSettingsInput,
  WorktreeInfo,
  WorktreeSettings,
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
import * as ProjectService from "./ProjectService.ts";
import {
  addWorktree,
  type ChangedFile,
  canonicalPath,
  carryChangesInto,
  describeHead,
  dropUntouchedBranch,
  isDirty,
  isValidBranchName,
  listChangedFiles,
  listLocalChanges,
  listWorktrees,
  readHeadSha,
  refExists,
  removeWorktree,
  runGit,
  runSetupScript,
  type WorktreeCheckout,
} from "./worktree/gitWorktree.ts";
import { findRestoreBlocker } from "./worktree/restoreBlocker.ts";
import { resolveStartPoint, type StartPoint } from "./worktree/startPoint.ts";
import {
  describeBranchConflict,
  findBranchConflict,
  listLocalBranches,
  pickFreeName,
} from "./worktree/worktreeNames.ts";
import {
  forgetOwnedWorktree,
  isOwnedWorktree,
  readWorktreeSettings,
  readCreatedBranch,
  recordOwnedWorktree,
  removeEmptyWorktreeFolder,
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

interface ProvisionWorktreeInput {
  readonly project: Project;
  readonly baseBranch: string;
  readonly titleHint: string;
  readonly threadId: string;
  readonly branch?: string | undefined;
  readonly baseRef?: string | undefined;
  readonly startFromOrigin?: boolean | undefined;
  readonly carryChanges?: boolean;
  readonly runSetupScript?: boolean;
}

interface ProvisionedWorktree {
  readonly worktreePath: string;
  readonly branch: string;
  readonly startedFromOrigin: boolean;
  readonly carriedChanges: boolean;
  readonly setup?: WorktreeSetupResult;
}

interface RestoreWorktreeInput {
  readonly project: Project;
  readonly worktreePath: string;
  readonly branch: string;
  readonly runSetupScript: boolean;
}

type RestoreTarget = Pick<RestoreWorktreeInput, "worktreePath" | "branch">;

interface AttachedWorktree {
  readonly path: string;
  readonly branch: string;
}

interface WorktreeServiceShape {
  readonly getSettings: () => Effect.Effect<WorktreeSettings>;
  readonly updateSettings: (
    input: UpdateWorktreeSettingsInput,
  ) => Effect.Effect<WorktreeSettings, WorktreeServiceError>;
  readonly provision: (
    input: ProvisionWorktreeInput,
  ) => Effect.Effect<ProvisionedWorktree, WorktreeServiceError>;
  /** Recreates a missing Scuttle-managed worktree at its old path on its old branch. */
  readonly restore: (
    input: RestoreWorktreeInput,
  ) => Effect.Effect<ProvisionedWorktree, WorktreeServiceError>;
  readonly restorable: (
    project: Project,
    worktreePath: string,
    branch: string,
  ) => Effect.Effect<boolean>;
  readonly resolveAttached: (
    project: Project,
    path: string,
  ) => Effect.Effect<AttachedWorktree, WorktreeServiceError>;
  readonly listProjectWorktrees: (
    projectId: ProjectId,
  ) => Effect.Effect<ReadonlyArray<WorktreeInfo>, WorktreeServiceError>;
  readonly removeProjectWorktree: (
    projectId: ProjectId,
    input: RemoveWorktreeInput,
  ) => Effect.Effect<void, WorktreeServiceError>;
  readonly ownedByThread: (worktreePath: string, threadId: string) => boolean;
  readonly release: (
    projectPath: string,
    worktreePath: string,
    threadId: string,
    options: { readonly discardChanges: boolean },
  ) => Effect.Effect<void>;
  readonly localChanges: (cwd: string) => Effect.Effect<ReadonlyArray<ChangedFile>>;
  readonly describeHead: (cwd: string, baseBranch: string) => Effect.Effect<string | undefined>;
  readonly changedFiles: (cwd: string) => Effect.Effect<ReadonlyArray<string>>;
  /** The setup result of a worktree this server provisioned, while it exists. */
  readonly setupResult: (worktreePath: string) => WorktreeSetupResult | undefined;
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
    return topLevel.stdout.trim() || project.path;
  });

  const projectWorktrees = (project: Project) =>
    requireRepoRoot(project).pipe(
      Effect.flatMap((root) => listWorktrees(root).pipe(Effect.mapError(invalid))),
    );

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
    const discard = discardCreated(root, worktreePath, checkout);
    yield* addWorktree({ repoRoot: root, path: worktreePath, checkout, onCancel: discard }).pipe(
      Effect.mapError(invalid),
    );
    let carriedChanges = false;
    // Once local changes move in, the worktree is their only copy, so a later failure keeps it.
    // The move and the flag that records it can't be split by an interruption.
    const finish = Effect.gen(function* () {
      if (input.carryChangesLabel !== null) {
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
    const worktrees = yield* listWorktrees(root).pipe(Effect.mapError(invalid));
    const holder = worktrees.find((wt) => wt.branch === taken);
    return yield* conflict(describeBranchConflict(branch, taken, holder?.path));
  });

  const resolveStart = Effect.fn("WorktreeService.resolveStart")(function* (
    root: string,
    input: ProvisionWorktreeInput,
    startFromOriginDefault: boolean,
  ) {
    if (input.carryChanges) return { ref: "HEAD", fromOrigin: false };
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
    const settings = readWorktreeSettings(db, config.worktreeRoot);
    const start = yield* resolveStart(root, input, settings.startFromOrigin);
    const localBranches = yield* listLocalBranches(root);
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
    if (!(yield* isValidBranchName(root, branch))) {
      return yield* invalid(`"${branch}" is not a valid branch name.`);
    }
    if (NodeFS.existsSync(worktreePath)) {
      return yield* conflict(`Worktree path already exists: ${worktreePath}`);
    }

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
    const root = topLevel.stdout.trim() || project.path;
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
    const worktrees = yield* projectWorktrees(project);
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
    const listed = yield* projectWorktrees(yield* requireProject(projectId));
    return listed.map((wt): WorktreeInfo => {
      const users = wt.isMain ? [] : threadsUsingWorktree(db, wt.path);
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
    const worktrees = yield* projectWorktrees(project);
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
    if (match.isDirty === true && input.force !== true) {
      return yield* conflict(
        `Worktree ${match.path} has uncommitted changes. Commit them or pass force: true to discard.`,
      );
    }
    const owned = isOwnedWorktree(db, match.path);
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
