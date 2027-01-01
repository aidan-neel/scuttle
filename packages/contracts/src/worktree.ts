import * as Schema from "effect/Schema";
import { Thread } from "./thread.ts";
import { WorktreeIsolation, WorktreeSlot } from "./worktreeSlots.ts";

export const WorktreeInfo = Schema.Struct({
  path: Schema.String,
  branch: Schema.NullOr(Schema.String),
  head: Schema.NullOr(Schema.String),
  isMain: Schema.Boolean,
  isBare: Schema.Boolean,
  isDirty: Schema.optionalKey(Schema.Boolean),
  usedBy: Schema.optionalKey(Schema.Array(Schema.String)),
  slot: Schema.optionalKey(Schema.Number),
});
export type WorktreeInfo = typeof WorktreeInfo.Type;

export const ThreadWorktreeStatus = Schema.Struct({
  attached: Schema.Boolean,
  path: Schema.NullOr(Schema.String),
  exists: Schema.Boolean,
  branch: Schema.String,
  projectRoot: Schema.String,
  startFromOriginDefault: Schema.Boolean,
  dirty: Schema.Boolean,
  ownedByThread: Schema.Boolean,
  changedFileCount: Schema.Number,
  changedFiles: Schema.Array(Schema.String),
  cwd: Schema.String,
  movesAtNextTurn: Schema.Boolean,
  restorable: Schema.Boolean,
  slot: Schema.optionalKey(WorktreeSlot),
});
export type ThreadWorktreeStatus = typeof ThreadWorktreeStatus.Type;

const RefName = Schema.String.check(Schema.isPattern(/^[^\s~^:?*[\\-][^\s~^:?*[\\]*$/));

export const WorktreeHandoffInput = Schema.Struct({
  branch: Schema.optionalKey(RefName),
  baseRef: Schema.optionalKey(RefName),
  startFromOrigin: Schema.optionalKey(Schema.Boolean),
  runSetupScript: Schema.optionalKey(Schema.Boolean),
  restore: Schema.optionalKey(Schema.Boolean),
});
export type WorktreeHandoffInput = typeof WorktreeHandoffInput.Type;

export const WorktreeSetupResult = Schema.Struct({
  script: Schema.String,
  exitCode: Schema.NullOr(Schema.Number),
  timedOut: Schema.Boolean,
  durationMs: Schema.Number,
  output: Schema.String,
});
export type WorktreeSetupResult = typeof WorktreeSetupResult.Type;

const WorktreeHandoffWarning = Schema.Struct({
  code: Schema.Literal("setup_failed"),
  message: Schema.String,
});

export const WorktreeHandoffResult = Schema.Struct({
  thread: Thread,
  worktreePath: Schema.String,
  branch: Schema.String,
  startedFromOrigin: Schema.Boolean,
  carriedChanges: Schema.Boolean,
  movesAtNextTurn: Schema.Boolean,
  setup: Schema.optionalKey(WorktreeSetupResult),
  isolation: Schema.optionalKey(WorktreeIsolation),
  warnings: Schema.optionalKey(Schema.Array(WorktreeHandoffWarning)),
});
export type WorktreeHandoffResult = typeof WorktreeHandoffResult.Type;

export const WorktreeSettings = Schema.Struct({
  worktreeRoot: Schema.String,
  branchPrefix: Schema.String,
  startFromOrigin: Schema.Boolean,
});
export type WorktreeSettings = typeof WorktreeSettings.Type;

export const UpdateWorktreeSettingsInput = Schema.Struct({
  worktreeRoot: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))),
  branchPrefix: Schema.optionalKey(
    Schema.String.check(Schema.isPattern(/^[A-Za-z0-9._/-]{0,40}$/)),
  ),
  startFromOrigin: Schema.optionalKey(Schema.Boolean),
});
export type UpdateWorktreeSettingsInput = typeof UpdateWorktreeSettingsInput.Type;

export const RemoveWorktreeInput = Schema.Struct({
  path: Schema.String.check(Schema.isMinLength(1)),
  force: Schema.optionalKey(Schema.Boolean),
});
export type RemoveWorktreeInput = typeof RemoveWorktreeInput.Type;
