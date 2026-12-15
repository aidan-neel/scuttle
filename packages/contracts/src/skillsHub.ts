import { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";

export const SkillsHubMode = Schema.Literals(["local-hub", "remote-hub"]);
export type SkillsHubMode = typeof SkillsHubMode.Type;

export const SkillsHubConfig = Schema.Struct({
  mode: SkillsHubMode,
  hubUrl: Schema.String,
  repoUrl: Schema.String,
  branch: Schema.String,
  autoSync: Schema.Boolean,
});
export type SkillsHubConfig = typeof SkillsHubConfig.Type;

export const UpdateSkillsHubConfigInput = Schema.Struct({
  mode: Schema.optionalKey(SkillsHubMode),
  hubUrl: Schema.optionalKey(Schema.String),
  repoUrl: Schema.optionalKey(Schema.String),
  branch: Schema.optionalKey(Schema.String),
  autoSync: Schema.optionalKey(Schema.Boolean),
});
export type UpdateSkillsHubConfigInput = typeof UpdateSkillsHubConfigInput.Type;

export const SkillBundleFile = Schema.Struct({
  path: Schema.String,
  content: Schema.String,
  sha256: Schema.String,
});
export type SkillBundleFile = typeof SkillBundleFile.Type;

export const SkillBundleEntry = Schema.Struct({
  id: Schema.String,
  files: Schema.Array(SkillBundleFile),
});
export type SkillBundleEntry = typeof SkillBundleEntry.Type;

export const SkillsHubBundle = Schema.Struct({
  revision: Schema.String,
  updatedAt: Schema.String,
  sourceLabel: Schema.String,
  skills: Schema.Array(SkillBundleEntry),
});
export type SkillsHubBundle = typeof SkillsHubBundle.Type;

export const HarnessSyncStatus = Schema.Literals(["synced", "behind", "conflict", "not-installed"]);
export type HarnessSyncStatus = typeof HarnessSyncStatus.Type;

export const HarnessSyncState = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  path: Schema.String,
  status: HarnessSyncStatus,
  linkedCount: Schema.Number,
  conflictDetail: Schema.optionalKey(Schema.String),
});
export type HarnessSyncState = typeof HarnessSyncState.Type;

export const FleetEnvironmentSyncStatus = Schema.Literals([
  "synced",
  "behind",
  "conflict",
  "offline",
  "unconfigured",
]);
export type FleetEnvironmentSyncStatus = typeof FleetEnvironmentSyncStatus.Type;

export const FleetEnvironmentSkillState = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  os: Schema.String,
  online: Schema.Boolean,
  isLocal: Schema.Boolean,
  status: FleetEnvironmentSyncStatus,
  revision: Schema.NullOr(Schema.String),
  harnesses: Schema.Array(HarnessSyncState),
});
export type FleetEnvironmentSkillState = typeof FleetEnvironmentSkillState.Type;

export const SkillsHubStatus = Schema.Struct({
  config: SkillsHubConfig,
  revision: Schema.String,
  lastSyncedAt: Schema.NullOr(Schema.String),
  personalDir: Schema.String,
  personalSkillCount: Schema.Number,
  totalSkillCount: Schema.Number,
  localEdits: Schema.Array(Schema.String),
  harnesses: Schema.Array(HarnessSyncState),
  environments: Schema.Array(FleetEnvironmentSkillState),
  lastError: Schema.NullOr(Schema.String),
});
export type SkillsHubStatus = typeof SkillsHubStatus.Type;

export const SyncSkillsHubInput = Schema.Struct({
  force: Schema.optionalKey(Schema.Boolean),
});
export type SyncSkillsHubInput = typeof SyncSkillsHubInput.Type;

export const SkillsHubSyncResult = Schema.Struct({
  status: SkillsHubStatus,
  added: Schema.Number,
  updated: Schema.Number,
  skippedConflicts: Schema.Array(Schema.String),
  syncedHarnesses: Schema.Number,
});
export type SkillsHubSyncResult = typeof SkillsHubSyncResult.Type;

export const SaveSkillFileInput = Schema.Struct({
  content: Schema.String,
  file: Schema.optionalKey(Schema.String),
});
export type SaveSkillFileInput = typeof SaveSkillFileInput.Type;

export const SkillEditorSession = Schema.Struct({
  projectId: ProjectId,
  threadId: ThreadId,
});
export type SkillEditorSession = typeof SkillEditorSession.Type;
