import { TurnRouting } from "./agentMessage.ts";
import { ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { CloudProjectId } from "./cloud.ts";
import { CloudAgent, CloudThread, CloudTurn } from "./cloudFleetState.ts";
import { EnvironmentBinding, EnvironmentHandoffId } from "./environment.ts";
import { ProjectCandidate, ProjectMatchSource, ProjectTarget } from "./projectResolve.ts";
import { PrWatch } from "./prWatch.ts";
import { RemoteWorkerSnapshot } from "./remoteOrchestration.ts";
import { ScheduledTask, ScheduledTaskRun } from "./schedule.ts";

/** A machine that lists this can take a lead whose workers keep running on the old machine. */
export const LEAD_HANDOFF_FEATURE = "lead-handoff";

const Version = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

export const HandoffQueuedMessage = Schema.Struct({
  routing: Schema.optionalKey(TurnRouting),
  id: Schema.String,
  content: Schema.String,
  origin: Schema.optionalKey(Schema.String),
});
export type HandoffQueuedMessage = typeof HandoffQueuedMessage.Type;

/** A schedule that wakes the lead, with its newest runs first. */
export const LeadSchedule = Schema.Struct({
  task: ScheduledTask,
  runs: Schema.Array(Schema.Struct({ run: ScheduledTaskRun, turnId: Schema.NullOr(TurnId) })),
});
export type LeadSchedule = typeof LeadSchedule.Type;

/** What wakes the lead by itself. It works on the machine the lead is active on, and only there. */
export const LeadDuties = Schema.Struct({
  schedules: Schema.Array(LeadSchedule),
  prWatches: Schema.Array(PrWatch),
});
export type LeadDuties = typeof LeadDuties.Type;

/** What the next machine stores: the thread, its recent turns, and the agent it belongs to. */
export const LeadRecord = Schema.Struct({
  thread: CloudThread,
  turns: Schema.Array(CloudTurn),
  agent: Schema.NullOr(CloudAgent),
});
export type LeadRecord = typeof LeadRecord.Type;

/** Workers that keep running on `environment` and report to the lead from there. */
export const LeadCrew = Schema.Struct({
  environment: EnvironmentBinding,
  workers: Schema.Array(RemoteWorkerSnapshot),
});
export type LeadCrew = typeof LeadCrew.Type;

export const HandoffImportInput = Schema.Struct({
  handoffId: EnvironmentHandoffId,
  source: EnvironmentBinding,
  project: ProjectTarget,
  record: LeadRecord,
  summary: Schema.String,
  fromCwd: Schema.String,
  crew: LeadCrew,
});
export type HandoffImportInput = typeof HandoffImportInput.Type;

export const HandoffImportedResult = Schema.Struct({
  threadId: ThreadId,
  cwd: Schema.String,
  project: ProjectCandidate,
  matchedBy: ProjectMatchSource,
  warnings: Schema.Array(Schema.String),
});
export type HandoffImportedResult = typeof HandoffImportedResult.Type;

export const HandoffCompleteInput = Schema.Struct({
  handoffId: EnvironmentHandoffId,
  queued: Schema.Array(HandoffQueuedMessage),
  duties: LeadDuties,
});
export type HandoffCompleteInput = typeof HandoffCompleteInput.Type;

export const HandoffAbortInput = Schema.Struct({ handoffId: EnvironmentHandoffId });
export type HandoffAbortInput = typeof HandoffAbortInput.Type;

export const HandoffExportInput = Schema.Struct({
  handoffId: EnvironmentHandoffId,
  to: EnvironmentBinding,
});
export type HandoffExportInput = typeof HandoffExportInput.Type;

export const HandoffExportResult = Schema.Struct({
  record: LeadRecord,
  sessionEpoch: Schema.Int,
  lastTurnId: Schema.NullOr(TurnId),
  summary: Schema.String,
  workers: Schema.Array(RemoteWorkerSnapshot),
  cloudProjectId: Schema.NullOr(CloudProjectId),
});
export type HandoffExportResult = typeof HandoffExportResult.Type;

/** Turns the old machine's copy into a pointer. Its running workers then report to `origin`. */
export const HandoffReleaseInput = Schema.Struct({
  handoffId: EnvironmentHandoffId,
  to: EnvironmentBinding,
  origin: Schema.String,
  toThreadId: ThreadId,
  toCwd: Schema.String,
  summary: Schema.String,
  bindingVersion: Version,
  /** The session the export read. Null releases whatever is there and stops a running turn. */
  sessionEpoch: Schema.NullOr(Schema.Int),
  /** The newest turn the export read. A later one makes the release a conflict. */
  lastTurnId: Schema.NullOr(TurnId),
});
export type HandoffReleaseInput = typeof HandoffReleaseInput.Type;

export const ReleasedLead = Schema.Struct({
  kind: Schema.Literal("released"),
  queued: Schema.Array(HandoffQueuedMessage),
  workers: Schema.Array(RemoteWorkerSnapshot),
  duties: LeadDuties,
});
export type ReleasedLead = typeof ReleasedLead.Type;

/** The lead had already gone on to a third machine, which is the one that has to let go. */
export const PassedOnLead = Schema.Struct({
  kind: Schema.Literal("passed-on"),
  environment: EnvironmentBinding,
  threadId: ThreadId,
  bindingVersion: Version,
});
export type PassedOnLead = typeof PassedOnLead.Type;

export const HandoffReleaseResult = Schema.Union([ReleasedLead, PassedOnLead]);
export type HandoffReleaseResult = typeof HandoffReleaseResult.Type;
