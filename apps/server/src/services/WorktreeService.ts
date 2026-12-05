import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type {
  Project,
  RemoveWorktreeInput,
  UpdateWorktreeSettingsInput,
  WorktreeInfo,
  WorktreeSettings,
  WorktreeSetupResult,
} from "@scuttle/contracts";
import type { ProjectId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../config.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as ProjectService from "./ProjectService.ts";
import {
  addWorktree,
  dropUntouchedBranch,
  readHeadSha,
  refExists,
  canonicalPath,
  carryChangesInto,
  describeHead,
  type ChangedFile,
  isDirty,
  isValidBranchName,
  listChangedFiles,
  listLocalChanges,
  listWorktrees,
  removeWorktree,
  resolveStartPoint,
  runGit,
  runSetupScript,
  sanitizeSlug,
} from "./worktree/gitWorktree.ts";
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

const MAX_NAME_ATTEMPTS = 20;

const pickFreeName = Effect.fn("WorktreeService.pickFreeName")(function* (input: {
  readonly root: string;
  readonly settings: WorktreeSettings;
  readonly leaf: string;
  readonly requestedBranch: string | undefined;
}) {
  const { root, settings, requestedBranch } = input;
  const dir = NodePath.join(settings.worktreeRoot, sanitizeSlug(NodePath.basename(root)));
  const candidate = (attempt: number) => {
    const leaf = attempt === 1 ? input.leaf : `${input.leaf}-${attempt}`;
    return {
      branch: requestedBranch ?? `${settings.branchPrefix}${leaf}`,
      worktreePath: NodePath.join(dir, leaf),
    };
  };

  for (let attempt = 1; attempt <= MAX_NAME_ATTEMPTS; attempt++) {
    const next = candidate(attempt);
    if (NodeFS.existsSync(next.worktreePath)) continue;
    if (requestedBranch === undefined && (yield* refExists(root, `refs/heads/${next.branch}`))) {
      continue;
    }
    return next;
  }
  return candidate(1);
});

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
    const shortId = input.threadId.slice(0, 6).toLowerCase();
    const slug = sanitizeSlug(input.branch ?? input.titleHint);
    const { branch, worktreePath } = yield* pickFreeName({
      root,
      settings,
      leaf: `${slug}-${shortId}`,
      requestedBranch: input.branch?.trim() || undefined,
    });
    if (!(yield* isValidBranchName(root, branch))) {
      return yield* invalid(`"${branch}" is not a valid branch name.`);
    }
    if (NodeFS.existsSync(worktreePath)) {
      return yield* conflict(`Worktree path already exists: ${worktreePath}`);
    }

    const start = input.carryChanges
      ? { ref: "HEAD", fromOrigin: false }
      : input.baseRef !== undefined
        ? { ref: input.baseRef, fromOrigin: false }
        : yield* resolveStartPoint({
            repoRoot: root,
            baseBranch: input.baseBranch,
            startFromOrigin: input.startFromOrigin ?? settings.startFromOrigin,
          });
    yield* addWorktree({ repoRoot: root, path: worktreePath, branch, startPoint: start.ref }).pipe(
      Effect.mapError(invalid),
    );
    const carriedChanges = input.carryChanges
      ? yield* carryChangesInto({
          sourceRoot: root,
          worktreePath,
          branch,
          label: `scuttle handoff ${input.threadId}`,
        }).pipe(Effect.mapError(conflict))
      : false;
    const startSha = yield* readHeadSha(worktreePath);
    recordOwnedWorktree(db, worktreePath, input.project.id, { branch, startSha });

    const script = input.project.worktreeSetupScript?.trim() ?? "";
    const setup =
      script.length > 0 && input.runSetupScript !== false
        ? yield* runSetupScript(worktreePath, script)
        : undefined;
    if (setup !== undefined) setupResults.set(canonicalPath(worktreePath), setup);
    return {
      worktreePath,
      branch,
      startedFromOrigin: start.fromOrigin,
      carriedChanges,
      ...(setup !== undefined ? { setup } : {}),
    };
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
