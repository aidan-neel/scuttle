import { ProjectId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";

/** A worktree's place on this machine: a number no other worktree holds, and the ports that go with it. */
export const WorktreeSlot = Schema.Struct({
  slot: Schema.Number,
  port: Schema.Number,
  portCount: Schema.Number,
  path: Schema.String,
  workspaceName: Schema.String,
  rootPath: Schema.String,
  projectId: ProjectId,
});
export type WorktreeSlot = typeof WorktreeSlot.Type;

export const WorktreeEnvChangeKind = Schema.Literals([
  "port",
  "url",
  "database",
  "redis",
  "compose",
]);
export type WorktreeEnvChangeKind = typeof WorktreeEnvChangeKind.Type;

/** Names the key only. Env values are secrets and never leave the files they live in. */
export const WorktreeEnvChange = Schema.Struct({
  file: Schema.String,
  key: Schema.String,
  kind: WorktreeEnvChangeKind,
});
export type WorktreeEnvChange = typeof WorktreeEnvChange.Type;

export const WorktreeEnvWarning = Schema.Struct({
  file: Schema.String,
  key: Schema.optionalKey(Schema.String),
  message: Schema.String,
});
export type WorktreeEnvWarning = typeof WorktreeEnvWarning.Type;

export const WorktreeFilesReport = Schema.Struct({
  source: Schema.Literals(["worktreeinclude", "default"]),
  copied: Schema.Array(Schema.String),
  changes: Schema.Array(WorktreeEnvChange),
  warnings: Schema.Array(WorktreeEnvWarning),
});
export type WorktreeFilesReport = typeof WorktreeFilesReport.Type;

/** What happened to the packages of one lockfile. `directory` is relative to the checkout. */
export const WorktreeDependencyResult = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("seeded"),
    directory: Schema.String,
    folders: Schema.Number,
  }),
  Schema.Struct({
    kind: Schema.Literal("installed"),
    directory: Schema.String,
    command: Schema.String,
    scriptsSkipped: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("skipped"),
    directory: Schema.String,
    reason: Schema.Literals(["setup-script", "disabled"]),
  }),
  Schema.Struct({
    kind: Schema.Literal("failed"),
    directory: Schema.String,
    command: Schema.String,
    message: Schema.String,
  }),
]);
export type WorktreeDependencyResult = typeof WorktreeDependencyResult.Type;

export const WorktreeIsolation = Schema.Struct({
  /** Null when every slot is taken. */
  slot: Schema.NullOr(WorktreeSlot),
  files: Schema.NullOr(WorktreeFilesReport),
  dependencies: Schema.Array(WorktreeDependencyResult),
});
export type WorktreeIsolation = typeof WorktreeIsolation.Type;

const Script = Schema.String.check(Schema.isMaxLength(20_000));

export const WorktreeHooks = Schema.Struct({
  run: Schema.NullOr(Script),
  runMode: Schema.Literals(["concurrent", "nonconcurrent"]),
  archive: Schema.NullOr(Script),
});
export type WorktreeHooks = typeof WorktreeHooks.Type;

export const ConductorSource = Schema.Literals([
  ".conductor/settings.toml",
  ".conductor/settings.local.toml",
  "conductor.json",
]);
export type ConductorSource = typeof ConductorSource.Type;

export const ConductorConfig = Schema.Struct({
  sources: Schema.Array(ConductorSource),
  setup: Schema.NullOr(Script),
  ...WorktreeHooks.fields,
});
export type ConductorConfig = typeof ConductorConfig.Type;

export const ConductorDetection = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("none") }),
  Schema.Struct({ kind: Schema.Literal("found"), config: ConductorConfig }),
  Schema.Struct({
    kind: Schema.Literal("invalid"),
    source: ConductorSource,
    message: Schema.String,
  }),
]);
export type ConductorDetection = typeof ConductorDetection.Type;

export const WorktreeProjectConfig = Schema.Struct({
  setupScript: Schema.NullOr(Schema.String),
  hooks: WorktreeHooks,
  hasWorktreeInclude: Schema.Boolean,
  /** Found in the repository. Nothing in it runs until someone imports it. */
  conductor: ConductorDetection,
});
export type WorktreeProjectConfig = typeof WorktreeProjectConfig.Type;

export const ImportConductorInput = Schema.Struct({
  overwrite: Schema.optionalKey(Schema.Boolean),
});
export type ImportConductorInput = typeof ImportConductorInput.Type;

export const WorktreeDiskUsage = Schema.Struct({
  path: Schema.String,
  branch: Schema.NullOr(Schema.String),
  isMain: Schema.Boolean,
  slot: Schema.NullOr(Schema.Number),
  /** Null when the folder is missing or could not be measured. */
  bytes: Schema.NullOr(Schema.Number),
});
export type WorktreeDiskUsage = typeof WorktreeDiskUsage.Type;

export const WorktreeDiskReport = Schema.Struct({
  worktrees: Schema.Array(WorktreeDiskUsage),
  /** The worktrees Scuttle can remove, so without the main checkout. */
  worktreeBytes: Schema.Number,
});
export type WorktreeDiskReport = typeof WorktreeDiskReport.Type;

const IdleDays = Schema.Number.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(3_650),
);

export const StaleWorktree = Schema.Struct({
  path: Schema.String,
  branch: Schema.String,
  slot: Schema.NullOr(Schema.Number),
  lastUsedAt: Schema.String,
});
export type StaleWorktree = typeof StaleWorktree.Type;

export const CleanupWorktreesInput = Schema.Struct({
  idleDays: Schema.optionalKey(IdleDays),
  /** Limits the cleanup to these worktrees. They must still be stale. */
  paths: Schema.optionalKey(Schema.Array(Schema.String.check(Schema.isMinLength(1)))),
  dryRun: Schema.optionalKey(Schema.Boolean),
});
export type CleanupWorktreesInput = typeof CleanupWorktreesInput.Type;

export const CleanupWorktreesResult = Schema.Struct({
  dryRun: Schema.Boolean,
  removed: Schema.Array(StaleWorktree),
  kept: Schema.Array(Schema.Struct({ path: Schema.String, reason: Schema.String })),
});
export type CleanupWorktreesResult = typeof CleanupWorktreesResult.Type;

export const OverlapFile = Schema.Struct({
  path: Schema.String,
  /** `uncommitted` files are not in a commit yet, so Git can't tell whether they merge. */
  status: Schema.Literals(["conflict", "merges", "uncommitted", "unknown"]),
});
export type OverlapFile = typeof OverlapFile.Type;

export const OverlapSide = Schema.Struct({
  path: Schema.String,
  branch: Schema.NullOr(Schema.String),
  threads: Schema.Array(Schema.String),
});
export type OverlapSide = typeof OverlapSide.Type;

export const WorktreeOverlap = Schema.Struct({
  left: OverlapSide,
  right: OverlapSide,
  risk: Schema.Literals(["conflict", "overlap"]),
  /** `files` means Git could not try the merge, so only the shared paths are known. */
  checkedBy: Schema.Literals(["merge-tree", "files"]),
  files: Schema.Array(OverlapFile),
});
export type WorktreeOverlap = typeof WorktreeOverlap.Type;

export const WorktreeOverlapReport = Schema.Struct({
  checked: Schema.Number,
  /** Active worktrees left out because there were too many to compare. */
  skipped: Schema.Number,
  overlaps: Schema.Array(WorktreeOverlap),
});
export type WorktreeOverlapReport = typeof WorktreeOverlapReport.Type;
