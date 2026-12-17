import { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";

export const SelfDevScope = Schema.Literals(["auto", "web", "server", "all"]);
export type SelfDevScope = typeof SelfDevScope.Type;

export const SelfDevLayer = Schema.Literals(["web", "server"]);
export type SelfDevLayer = typeof SelfDevLayer.Type;

export const SelfDevChangedArea = Schema.Literals(["web", "server", "native"]);
export type SelfDevChangedArea = typeof SelfDevChangedArea.Type;

export const SelfDevBuildState = Schema.Literals([
  "idle",
  "building",
  "verifying",
  "applied",
  "pending-restart",
  "rolled-back",
  "failed",
]);
export type SelfDevBuildState = typeof SelfDevBuildState.Type;

export const SelfDevRuntimeMode = Schema.Literals(["desktop", "standalone", "vite-dev"]);
export type SelfDevRuntimeMode = typeof SelfDevRuntimeMode.Type;

export const SelfDevDetectedProject = Schema.Struct({
  projectId: ProjectId,
  name: Schema.String,
  path: Schema.String,
  gitCommonDir: Schema.String,
});
export type SelfDevDetectedProject = typeof SelfDevDetectedProject.Type;

export const SelfDevSettings = Schema.Struct({
  enabled: Schema.Boolean,
  projectId: Schema.NullOr(ProjectId),
  autoApplyAgentChanges: Schema.Boolean,
  autoRestartServer: Schema.Boolean,
});
export type SelfDevSettings = typeof SelfDevSettings.Type;

export const UpdateSelfDevSettingsInput = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  projectId: Schema.optionalKey(Schema.NullOr(ProjectId)),
  autoApplyAgentChanges: Schema.optionalKey(Schema.Boolean),
  autoRestartServer: Schema.optionalKey(Schema.Boolean),
});
export type UpdateSelfDevSettingsInput = typeof UpdateSelfDevSettingsInput.Type;

export const SelfDevActiveBuild = Schema.Struct({
  generationId: Schema.String,
  sourcePath: Schema.String,
  branch: Schema.NullOr(Schema.String),
  headSha: Schema.NullOr(Schema.String),
  dirty: Schema.Boolean,
  threadId: Schema.NullOr(ThreadId),
  appliedAt: Schema.String,
  webDistDir: Schema.NullOr(Schema.String),
  webBuildId: Schema.NullOr(Schema.String),
  serverScriptPath: Schema.NullOr(Schema.String),
  layers: Schema.Array(SelfDevLayer),
  pendingAck: Schema.Boolean,
});
export type SelfDevActiveBuild = typeof SelfDevActiveBuild.Type;

export const SelfDevStatus = Schema.Struct({
  settings: SelfDevSettings,
  detectedProjects: Schema.Array(SelfDevDetectedProject),
  state: SelfDevBuildState,
  activeBuild: Schema.NullOr(SelfDevActiveBuild),
  pendingServerBuild: Schema.NullOr(SelfDevActiveBuild),
  nativeRebuildRequired: Schema.Boolean,
  nativeChangedFiles: Schema.Array(Schema.String),
  lastError: Schema.NullOr(Schema.String),
  lastBuildOutput: Schema.NullOr(Schema.String),
  lastAttemptAt: Schema.NullOr(Schema.String),
  runtimeMode: SelfDevRuntimeMode,
  canLiveSwapWeb: Schema.Boolean,
  canLiveRestartServer: Schema.Boolean,
});
export type SelfDevStatus = typeof SelfDevStatus.Type;

export const SelfDevApplyInput = Schema.Struct({
  cwd: Schema.optionalKey(Schema.String),
  threadId: Schema.optionalKey(ThreadId),
  scope: Schema.optionalKey(SelfDevScope),
});
export type SelfDevApplyInput = typeof SelfDevApplyInput.Type;

export const SelfDevApplyResult = Schema.Struct({
  status: SelfDevStatus,
  appliedWeb: Schema.Boolean,
  stagedServer: Schema.Boolean,
  serverRestartQueued: Schema.Boolean,
  nativeRebuildRequired: Schema.Boolean,
  changedAreas: Schema.Array(SelfDevChangedArea),
  summary: Schema.String,
});
export type SelfDevApplyResult = typeof SelfDevApplyResult.Type;

export const SelfDevAckInput = Schema.Struct({
  generationId: Schema.String,
});
export type SelfDevAckInput = typeof SelfDevAckInput.Type;

export const SelfDevStatusEvent = Schema.Struct({
  kind: Schema.Literals(["selfDev.status"]),
  status: SelfDevStatus,
});
export type SelfDevStatusEvent = typeof SelfDevStatusEvent.Type;
