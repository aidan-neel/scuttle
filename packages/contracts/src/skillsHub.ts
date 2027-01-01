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

/** What the harness's own instruction file holds of Scuttle's standards and model instructions. */
export const HarnessStandardsState = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("unsupported") }),
  Schema.Struct({
    kind: Schema.Literals(["off", "synced", "behind"]),
    path: Schema.String,
    /** An astack block shares the file. Scuttle writes next to it and never inside it. */
    hasAstackBlock: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("conflict"),
    path: Schema.String,
    hasAstackBlock: Schema.Boolean,
    detail: Schema.String,
  }),
]);
export type HarnessStandardsState = typeof HarnessStandardsState.Type;

export const HarnessSyncState = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  path: Schema.String,
  status: HarnessSyncStatus,
  linkedCount: Schema.Number,
  conflictDetail: Schema.optionalKey(Schema.String),
  standards: HarnessStandardsState,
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
  /** Whether syncing also writes standards and model instructions into each harness's own file. */
  standardsSync: Schema.Boolean,
  harnesses: Schema.Array(HarnessSyncState),
  environments: Schema.Array(FleetEnvironmentSkillState),
  lastError: Schema.NullOr(Schema.String),
});
export type SkillsHubStatus = typeof SkillsHubStatus.Type;

export const UpdateStandardsSyncInput = Schema.Struct({ enabled: Schema.Boolean });
export type UpdateStandardsSyncInput = typeof UpdateStandardsSyncInput.Type;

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

export const SkillInvocationEdge = Schema.Struct({
  from: Schema.String,
  to: Schema.String,
});
export type SkillInvocationEdge = typeof SkillInvocationEdge.Type;

export const SkillInvocationStat = Schema.Struct({
  skillId: Schema.String,
  command: Schema.String,
  count: Schema.Number,
  lastInvokedAt: Schema.NullOr(Schema.String),
  avgDurationMs: Schema.NullOr(Schema.Number),
  dailyCounts: Schema.Array(Schema.Number),
  invokes: Schema.Array(Schema.String),
  invokedBy: Schema.Array(Schema.String),
});
export type SkillInvocationStat = typeof SkillInvocationStat.Type;

export const SkillsInvocationReport = Schema.Struct({
  windowDays: Schema.Number,
  totalInvocations: Schema.Number,
  activeSkillsCount: Schema.Number,
  topSkillId: Schema.NullOr(Schema.String),
  totalEdges: Schema.Number,
  dailyTotals: Schema.Array(Schema.Number),
  skills: Schema.Array(SkillInvocationStat),
  edges: Schema.Array(SkillInvocationEdge),
});
export type SkillsInvocationReport = typeof SkillsInvocationReport.Type;
