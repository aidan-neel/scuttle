import { ProjectId, ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { EnvironmentId } from "./cloud.ts";
import { ForgeKind } from "./git.ts";

export const LOCAL_ENVIRONMENT_LABEL = "This machine";

/** A linked machine a project, thread, or bot runs on. Absent means this machine. */
export const EnvironmentBinding = Schema.Struct({
  id: EnvironmentId,
  name: Schema.String.check(Schema.isBetweenLength(1, 100)),
});
export type EnvironmentBinding = typeof EnvironmentBinding.Type;

export const environmentLabel = (binding: EnvironmentBinding | null | undefined): string =>
  binding?.name ?? LOCAL_ENVIRONMENT_LABEL;

/** `null` picks this machine; an id picks a linked environment. */
export const EnvironmentChoice = Schema.NullOr(EnvironmentId);
export type EnvironmentChoice = typeof EnvironmentChoice.Type;

const ABSOLUTE_PATH = /^(?:\/|~(?:\/|$)|[A-Za-z]:[\\/])/;

/** A folder on another machine: absolute or home-relative, one line, never checked on this disk. */
export const WorkspacePath = Schema.Trim.check(
  Schema.isBetweenLength(1, 1024),
  Schema.isPattern(/^[^\0\r\n]*$/, { message: "A workspace path must be a single line." }),
  Schema.isPattern(ABSOLUTE_PATH, {
    message: "Enter an absolute path, such as /home/you/repo or ~/repo.",
  }),
);

export const isWorkspacePath = Schema.is(WorkspacePath);

export const MoveEnvironmentInput = Schema.Struct({
  targetEnvironmentId: EnvironmentChoice,
  targetCwd: Schema.optionalKey(WorkspacePath),
  targetProjectId: Schema.optionalKey(ProjectId),
  discardRemoteWork: Schema.optionalKey(Schema.Boolean),
  finishMove: Schema.optionalKey(Schema.Boolean),
});
export type MoveEnvironmentInput = typeof MoveEnvironmentInput.Type;

/** A move to another machine picked while a turn runs. It applies once that turn ends. */
export const PendingEnvironmentMove = Schema.Struct({
  to: Schema.NullOr(EnvironmentBinding),
  queuedAt: Schema.String,
  targetCwd: Schema.optionalKey(WorkspacePath),
  targetProjectId: Schema.optionalKey(ProjectId),
  /** Why the move didn't happen. The thread stays here until the user retries or drops it. */
  failure: Schema.optionalKey(Schema.String),
});
export type PendingEnvironmentMove = typeof PendingEnvironmentMove.Type;

/** Picks the machine a thread moves to: now when idle, after the running turn otherwise. */
export const QueueEnvironmentMoveInput = Schema.Struct({
  targetEnvironmentId: EnvironmentChoice,
  targetCwd: Schema.optionalKey(WorkspacePath),
  targetProjectId: Schema.optionalKey(ProjectId),
  /** Continues from the last handoff when the machine that has the thread doesn't answer. */
  discardRemoteWork: Schema.optionalKey(Schema.Boolean),
});
export type QueueEnvironmentMoveInput = typeof QueueEnvironmentMoveInput.Type;

/** What a move leaves behind on the machine that has the thread now. */
export const EnvironmentMovePreview = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("ready"),
    isRunning: Schema.Boolean,
    activeWorkers: Schema.Int,
    uncommittedFiles: Schema.Int,
    unpushedCommits: Schema.Int,
    /** Queued messages whose attachments the move leaves behind. */
    queuedWithAttachments: Schema.Int,
    /** Webhooks whose address stays on this machine, which passes them on. */
    webhooks: Schema.Int,
    /** Hosts of the pull requests it watches. The next machine needs to be signed in to them. */
    watchedForges: Schema.Array(ForgeKind),
    /** An issue triage schedule reads GitHub, which each machine syncs by itself. */
    triagesIssues: Schema.Boolean,
  }),
  Schema.Struct({ kind: Schema.Literal("unreachable"), environment: EnvironmentBinding }),
]);
export type EnvironmentMovePreview = typeof EnvironmentMovePreview.Type;

export const EnvironmentHandoffId = Schema.String.pipe(Schema.brand("EnvironmentHandoffId"));
export type EnvironmentHandoffId = typeof EnvironmentHandoffId.Type;

/** One move of a thread between machines, shown in its transcript after `afterTurnId`. */
export const EnvironmentHandoff = Schema.Struct({
  id: EnvironmentHandoffId,
  threadId: ThreadId,
  afterTurnId: Schema.NullOr(TurnId),
  from: Schema.NullOr(EnvironmentBinding),
  to: Schema.NullOr(EnvironmentBinding),
  fromCwd: Schema.String,
  toCwd: Schema.String,
  summary: Schema.String,
  createdAt: Schema.String,
});
export type EnvironmentHandoff = typeof EnvironmentHandoff.Type;
