import { ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { CloudProjectId } from "./cloud.ts";
import { EnvironmentBinding, EnvironmentHandoffId } from "./environment.ts";
import { InteractionMode, ModelSelection, RuntimeMode } from "./provider.ts";
import { ProjectCandidate, ProjectMatchSource, ProjectTarget } from "./projectResolve.ts";
import { Thread } from "./thread.ts";

export const HandoffQueuedMessage = Schema.Struct({
  id: Schema.String,
  content: Schema.String,
  origin: Schema.optionalKey(Schema.String),
});
export type HandoffQueuedMessage = typeof HandoffQueuedMessage.Type;

export const HandoffImportInput = Schema.Struct({
  handoffId: EnvironmentHandoffId,
  source: Schema.NullOr(EnvironmentBinding),
  sourceThreadId: ThreadId,
  title: Schema.String,
  project: ProjectTarget,
  branch: Schema.optionalKey(Schema.String),
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  interactionMode: InteractionMode,
  summary: Schema.String,
  queued: Schema.Array(HandoffQueuedMessage),
});
export type HandoffImportInput = typeof HandoffImportInput.Type;

export const HandoffImportedResult = Schema.Struct({
  thread: Thread,
  project: ProjectCandidate,
  matchedBy: ProjectMatchSource,
  warnings: Schema.Array(Schema.String),
});
export type HandoffImportedResult = typeof HandoffImportedResult.Type;

export const HandoffExportResult = Schema.Struct({
  thread: Thread,
  summary: Schema.String,
  queued: Schema.Array(HandoffQueuedMessage),
  branch: Schema.optionalKey(Schema.String),
  cloudProjectId: Schema.NullOr(CloudProjectId),
});
export type HandoffExportResult = typeof HandoffExportResult.Type;
