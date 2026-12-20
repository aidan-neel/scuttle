import { omitUndefined } from "@scuttle/shared/object";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  type CreateProjectInput,
  type DirectoryEntry,
  type DirectoryListing,
  type EnsureScratchProjectInput,
  type EnvironmentBinding,
  type GitBranchInfo,
  type Project,
  SCRATCH_PROJECT_NAME,
  type UpdateProjectInput,
  WorkspacePath,
} from "@scuttle/contracts";
import { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../config.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import { expandHome } from "../providers/catalog.ts";
import { listProjectIssueAttachmentIds, listThreadAttachmentIds } from "./attachmentReferences.ts";
import { pruneAttachments } from "./AttachmentService.ts";
import { environmentResolver } from "./environment/EnvironmentDirectory.ts";
import { isLocalDirectoryAsync } from "./environment/localFolder.ts";
import { readEnvironmentBinding } from "./environment/environmentRows.ts";
import * as EventBus from "./EventBus.ts";
import * as GitService from "./GitService.ts";
import { makeScratchFolder } from "./scratchFolder.ts";

export class ProjectServiceError extends Schema.TaggedError<ProjectServiceError>()(
  "ProjectServiceError",
  {
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}

interface ProjectRow {
  readonly id: string;
  readonly name: string;
  readonly path: string;
  readonly is_git_repo: number;
  readonly is_scratch: number;
  readonly default_branch: string;
  readonly last_message: string | null;
  readonly last_activity_at: string | null;
  readonly worktree_setup_script: string | null;
  readonly thread_code: string | null;
  readonly environment_id: string | null;
  readonly environment_name: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

const PROJECT_COLUMNS =
  "id, name, path, is_git_repo, is_scratch, default_branch, last_message, last_activity_at, worktree_setup_script, thread_code, environment_id, environment_name, created_at, updated_at";

const rowToProject = (row: ProjectRow, folderPresent: boolean): Project => ({
  id: ProjectId.make(row.id),
  name: row.name,
  path: row.path,
  isGitRepo: row.is_git_repo === 1,
  isScratch: row.is_scratch === 1,
  defaultBranch: row.default_branch,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  ...omitUndefined({
    lastMessage: row.last_message || undefined,
    lastActivityAt: row.last_activity_at || undefined,
    worktreeSetupScript: row.worktree_setup_script || undefined,
    threadCode: row.thread_code || undefined,
    environment: readEnvironmentBinding(row) ?? undefined,
  }),
  ...(folderPresent ? {} : { folderMissing: true as const }),
});

const toProject = (row: ProjectRow): Effect.Effect<Project> =>
  row.environment_id !== null || row.is_scratch === 1
    ? Effect.succeed(rowToProject(row, true))
    : Effect.promise(() => isLocalDirectoryAsync(row.path)).pipe(
        Effect.map((present) => rowToProject(row, present)),
      );

const decodeWorkspacePath = Schema.decodeUnknownEffect(WorkspacePath);

const REMOTE_SCRATCH_ROOT = "~/.scuttle/scratch";

export class ProjectService extends Context.Service<
  ProjectService,
  {
    readonly list: () => Effect.Effect<ReadonlyArray<Project>>;
    readonly get: (id: ProjectId) => Effect.Effect<Project, ProjectServiceError>;
    readonly create: (input: CreateProjectInput) => Effect.Effect<Project, ProjectServiceError>;
    readonly ensureScratch: (
      input: EnsureScratchProjectInput,
    ) => Effect.Effect<Project, ProjectServiceError>;
    readonly update: (
      id: ProjectId,
      input: UpdateProjectInput,
    ) => Effect.Effect<Project, ProjectServiceError>;
    readonly remove: (id: ProjectId) => Effect.Effect<void, ProjectServiceError>;
    readonly listBranches: (
      id: ProjectId,
    ) => Effect.Effect<ReadonlyArray<GitBranchInfo>, ProjectServiceError>;
    /** Drops cached branch lists after a change that adds or removes branches or worktrees. */
    readonly invalidateBranches: Effect.Effect<void>;
    readonly touchActivity: (id: ProjectId, lastMessage: string) => Effect.Effect<void>;
    readonly listDirectory: (
      rawPath?: string,
      options?: { readonly includeFiles?: boolean },
    ) => Effect.Effect<DirectoryListing, ProjectServiceError>;
  }
>()("scuttle/server/ProjectService") {}

const make = Effect.gen(function* () {
  const { db } = yield* Sqlite.SqliteDatabase;
  const serverConfig = yield* Effect.serviceOption(ServerConfig.ServerConfig);
  const git = yield* GitService.GitService;
  const eventBus = yield* EventBus.EventBus;
  const resolveEnvironment = yield* environmentResolver;
  const localScratchRoot =
    serverConfig._tag === "Some"
      ? serverConfig.value.scratchRoot
      : NodePath.join(NodeOS.homedir(), ".scuttle", "scratch");

  const list = () =>
    Effect.suspend(() => {
      const rows = db
        .query<ProjectRow, []>(
          `SELECT ${PROJECT_COLUMNS}
           FROM projects
           ORDER BY COALESCE(last_activity_at, updated_at) DESC`,
        )
        .all();
      return Effect.forEach(rows, toProject, { concurrency: 16 });
    });

  const get = Effect.fn("ProjectService.get")(function* (id: ProjectId) {
    const row = db
      .query<ProjectRow, [string]>(`SELECT ${PROJECT_COLUMNS} FROM projects WHERE id = ?`)
      .get(id);
    if (!row) {
      return yield* new ProjectServiceError({ detail: `Project "${id}" was not found.` });
    }
    return yield* toProject(row);
  });

  const findByPath = (path: string, environment: EnvironmentBinding | null) =>
    db
      .query<ProjectRow, [string, string | null]>(
        `SELECT ${PROJECT_COLUMNS} FROM projects WHERE path = ? AND environment_id IS ?`,
      )
      .get(path, environment?.id ?? null);

  const insertProject = Effect.fn("ProjectService.insertProject")(function* (row: {
    readonly path: string;
    readonly name: string | undefined;
    readonly isGitRepo: boolean;
    readonly defaultBranch: string;
    readonly environment: EnvironmentBinding | null;
    readonly isScratch: boolean;
  }) {
    const existing = findByPath(row.path, row.environment);
    if (existing) return yield* toProject(existing);

    const id = ProjectId.make(crypto.randomUUID());
    const name = row.name?.trim() || NodePath.basename(row.path) || "project";
    const now = new Date().toISOString();
    yield* Effect.try({
      try: () =>
        db
          .prepare(
            `INSERT INTO projects
               (id, name, path, is_git_repo, is_scratch, default_branch, last_message, last_activity_at, environment_id, environment_name, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?)`,
          )
          .run(
            id,
            name,
            row.path,
            row.isGitRepo ? 1 : 0,
            row.isScratch ? 1 : 0,
            row.defaultBranch,
            row.environment?.id ?? null,
            row.environment?.name ?? null,
            now,
            now,
          ),
      catch: (error) =>
        new ProjectServiceError({
          detail: String(error).includes("UNIQUE")
            ? `Another project already uses ${row.path}.`
            : `Could not save the project at ${row.path}: ${String(error)}`,
        }),
    });

    const created = yield* get(id);
    yield* eventBus.publish({ kind: "project.upserted", project: created });
    return created;
  });

  const createRemote = Effect.fn("ProjectService.createRemote")(function* (
    input: CreateProjectInput,
    environment: EnvironmentBinding,
  ) {
    if (input.createIfMissing === true) {
      return yield* new ProjectServiceError({
        detail: `Creating a new folder works only on this machine. Pick an existing folder on ${environment.name}.`,
      });
    }

    const path = yield* decodeWorkspacePath(input.path).pipe(
      Effect.mapError(
        () =>
          new ProjectServiceError({
            detail: `Enter an absolute folder path on ${environment.name}, such as /home/you/repo.`,
          }),
      ),
    );

    return yield* insertProject({
      path,
      name: input.name,
      isGitRepo: false,
      defaultBranch: "main",
      environment,
      isScratch: false,
    });
  });

  const create = Effect.fn("ProjectService.create")(function* (input: CreateProjectInput) {
    const environment = yield* resolveEnvironment(input.environmentId).pipe(
      Effect.mapError((error) => new ProjectServiceError({ detail: error.message })),
    );
    if (environment !== null) return yield* createRemote(input, environment);

    const expanded = expandHome(input.path);
    const resolved = NodePath.resolve(expanded);
    if (!NodeFS.existsSync(resolved) && input.createIfMissing === true) {
      yield* Effect.try({
        try: () => NodeFS.mkdirSync(resolved, { recursive: true }),
        catch: () =>
          new ProjectServiceError({
            detail: `Could not create folder ${resolved}. Check that its parent folder is writable.`,
          }),
      });
    }
    if (!NodeFS.existsSync(resolved)) {
      return yield* new ProjectServiceError({ detail: `Directory does not exist: ${resolved}` });
    }
    if (!NodeFS.statSync(resolved).isDirectory()) {
      return yield* new ProjectServiceError({ detail: `Path is not a directory: ${resolved}` });
    }

    const inspection = yield* git.inspectRepo(resolved);

    return yield* insertProject({
      path: inspection.isGitRepo ? inspection.rootPath : resolved,
      name: input.name,
      isGitRepo: inspection.isGitRepo,
      defaultBranch: inspection.defaultBranch,
      environment: null,
      isScratch: false,
    });
  });

  const findScratch = (environment: EnvironmentBinding | null) =>
    db
      .query<ProjectRow, [string | null]>(
        `SELECT ${PROJECT_COLUMNS} FROM projects WHERE is_scratch = 1 AND environment_id IS ?`,
      )
      .get(environment?.id ?? null);

  const ensureScratch = Effect.fn("ProjectService.ensureScratch")(function* (
    input: EnsureScratchProjectInput,
  ) {
    const environment = yield* resolveEnvironment(input.environmentId).pipe(
      Effect.mapError((error) => new ProjectServiceError({ detail: error.message })),
    );
    const existing = findScratch(environment);
    const path = existing?.path ?? (environment === null ? localScratchRoot : REMOTE_SCRATCH_ROOT);
    if (environment === null) {
      yield* makeScratchFolder(path).pipe(
        Effect.mapError((detail) => new ProjectServiceError({ detail })),
      );
    }
    if (existing) return yield* toProject(existing);

    return yield* insertProject({
      path,
      name: SCRATCH_PROJECT_NAME,
      isGitRepo: false,
      defaultBranch: "main",
      environment,
      isScratch: true,
    });
  });

  const update = Effect.fn("ProjectService.update")(function* (
    id: ProjectId,
    input: UpdateProjectInput,
  ) {
    const existing = yield* get(id);
    if (existing.isScratch && input.name !== undefined && input.name.trim() !== existing.name) {
      return yield* new ProjectServiceError({
        detail: `"${SCRATCH_PROJECT_NAME}" holds threads without a folder and keeps its name.`,
      });
    }
    const name = input.name?.trim() ?? existing.name;
    const script =
      input.worktreeSetupScript === undefined
        ? (existing.worktreeSetupScript ?? null)
        : input.worktreeSetupScript?.trim() || null;
    const threadCode =
      input.threadCode === undefined ? (existing.threadCode ?? null) : input.threadCode;
    db.prepare(
      "UPDATE projects SET name = ?, worktree_setup_script = ?, thread_code = ?, updated_at = ? WHERE id = ?",
    ).run(name, script, threadCode, new Date().toISOString(), existing.id);
    if (name !== existing.name) {
      db.prepare("UPDATE threads SET project_name = ? WHERE project_id = ?").run(name, existing.id);
    }
    const updated = yield* get(id);
    yield* eventBus.publish({ kind: "project.upserted", project: updated });
    return updated;
  });

  const remove = Effect.fn("ProjectService.remove")(function* (id: ProjectId) {
    const existing = yield* get(id);
    const keep = db
      .query("SELECT 1 FROM agents WHERE project_id = ? AND is_default = 1 LIMIT 1")
      .get(id);
    if (keep && !existing.isScratch) {
      return yield* new ProjectServiceError({
        detail: "Cannot remove a project that owns the default Scuttle agent.",
      });
    }
    const exclude = keep
      ? " AND id NOT IN (SELECT primary_thread_id FROM agents WHERE is_default = 1)"
      : "";
    const threadIds = db
      .query<{ id: string }, [string]>(`SELECT id FROM threads WHERE project_id = ?${exclude}`)
      .all(id)
      .map((row) => ThreadId.make(row.id));
    const imageIds = listThreadAttachmentIds(db, threadIds);
    if (keep) {
      db.transaction(() => {
        const removeThread = db.prepare("DELETE FROM threads WHERE id = ?");
        for (const threadId of threadIds) removeThread.run(threadId);
      })();
      for (const threadId of threadIds) eventBus.publishSync({ kind: "thread.deleted", threadId });
      return yield* pruneAttachments(db, imageIds);
    }
    const issueImages = listProjectIssueAttachmentIds(db, id);
    db.transaction(() => {
      db.prepare(
        "DELETE FROM model_tier_configs WHERE scope_kind = 'project' AND target_id = ?",
      ).run(existing.id);
      db.prepare("DELETE FROM scuttle_worktrees WHERE project_id = ?").run(existing.id);
      db.prepare("DELETE FROM projects WHERE id = ?").run(existing.id);
    })();
    yield* eventBus.publish({ kind: "project.deleted", projectId: existing.id });
    yield* pruneAttachments(db, [...issueImages, ...imageIds]);
  });

  const listBranches = Effect.fn("ProjectService.listBranches")(function* (id: ProjectId) {
    const project = yield* get(id);
    if (project.environment !== undefined) {
      return [
        { name: project.defaultBranch, isCurrent: true, isDefault: true, isWorktree: false },
      ] satisfies ReadonlyArray<GitBranchInfo>;
    }
    return yield* git.listBranches(project.path);
  });

  const touchActivity = Effect.fn("ProjectService.touchActivity")(function* (
    id: ProjectId,
    lastMessage: string,
  ) {
    const now = new Date().toISOString();
    const snippet = lastMessage.trim().split(/\r?\n/)[0]?.slice(0, 120) ?? "";
    db.prepare(
      "UPDATE projects SET last_message = ?, last_activity_at = ?, updated_at = ? WHERE id = ?",
    ).run(snippet, now, now, id);
    const updated = yield* get(id).pipe(Effect.option);
    if (updated._tag === "Some") {
      yield* eventBus.publish({ kind: "project.upserted", project: updated.value });
    }
  });

  const IGNORED_DIRS = new Set(["node_modules", "dist", "target", ".git"]);
  const DIRECTORY_PROBE_CONCURRENCY = 32;

  const listDirectory = Effect.fn("ProjectService.listDirectory")(function* (
    rawPath?: string,
    options?: { readonly includeFiles?: boolean },
  ) {
    const includeFiles = options?.includeFiles === true;
    const target =
      rawPath && rawPath.trim().length > 0
        ? NodePath.resolve(expandHome(rawPath))
        : NodeOS.homedir();
    const isDirectory = yield* Effect.promise(() => isLocalDirectoryAsync(target));
    if (!isDirectory) {
      return yield* new ProjectServiceError({ detail: `Directory not found: ${target}` });
    }

    const rawEntries = yield* Effect.tryPromise({
      try: () => NodeFS.promises.readdir(target, { withFileTypes: true }),
      catch: () => new ProjectServiceError({ detail: `Cannot read directory: ${target}` }),
    });

    const visible = rawEntries.filter((dirent) => !dirent.name.startsWith("."));
    const entries = yield* Effect.forEach(
      visible,
      (dirent) =>
        Effect.promise(async (): Promise<DirectoryEntry | null> => {
          const fullPath = NodePath.join(target, dirent.name);
          if (dirent.isDirectory()) {
            if (includeFiles && IGNORED_DIRS.has(dirent.name)) return null;
            const isGitRepo = await NodeFS.promises.access(NodePath.join(fullPath, ".git")).then(
              () => true,
              () => false,
            );

            return {
              name: dirent.name,
              path: fullPath,
              isGitRepo,
              ...(includeFiles ? { kind: "directory" as const } : {}),
            };
          }
          if (includeFiles && dirent.isFile()) {
            return { name: dirent.name, path: fullPath, isGitRepo: false, kind: "file" };
          }

          return null;
        }),
      { concurrency: DIRECTORY_PROBE_CONCURRENCY },
    ).pipe(Effect.map((probed) => probed.filter((entry) => entry !== null)));
    entries.sort((a, b) => {
      const aFile = a.kind === "file" ? 1 : 0;
      const bFile = b.kind === "file" ? 1 : 0;
      if (aFile !== bFile) return aFile - bFile;
      if (a.isGitRepo !== b.isGitRepo) return a.isGitRepo ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    const parent = NodePath.dirname(target);
    return {
      path: target,
      parentPath: parent !== target ? parent : null,
      entries: entries.slice(0, includeFiles ? 200 : 100),
    };
  });

  // Seed the current workspace directory if no projects exist yet so CLI/dev mode is immediately usable.
  // Skip when running inside a packaged desktop bundle (whose cwd is the app's bin/ folder).
  const seedEnabled = serverConfig._tag === "Some" ? serverConfig.value.seedCwdProject : true;
  const existingCount = db
    .query<{ count: number }, []>("SELECT COUNT(*) AS count FROM projects")
    .get();
  if (seedEnabled && (existingCount?.count ?? 0) === 0) {
    const cwd = process.cwd();
    const isDesktopBundleBin = NodeFS.existsSync(
      NodePath.resolve(cwd, "../Resources/version.json"),
    );
    if (!isDesktopBundleBin) {
      const initialPath =
        NodePath.basename(cwd) === "server" && NodePath.basename(NodePath.dirname(cwd)) === "apps"
          ? NodePath.resolve(cwd, "../..")
          : cwd;
      yield* create({ path: initialPath }).pipe(Effect.ignore);
    }
  }

  return ProjectService.of({
    list,
    get,
    create,
    ensureScratch,
    update,
    remove,
    listBranches,
    invalidateBranches: git.invalidateBranches,
    touchActivity,
    listDirectory,
  });
});

export const layer = Layer.effect(ProjectService, make);
