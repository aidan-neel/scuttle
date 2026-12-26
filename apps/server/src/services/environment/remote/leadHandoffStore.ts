import type { Database } from "bun:sqlite";
import {
  type EnvironmentBinding,
  EnvironmentHandoffId,
  EnvironmentId,
  HandoffQueuedMessage,
  HandoffReleaseInput,
  LeadDuties,
  ThreadRuntime,
} from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { ResumedDuties } from "./leadDuties.ts";

/**
 * Where a move this machine drives stands. The row is written before the step it names, so a
 * crash or a lost connection leaves something to finish:
 *
 * - `staging`: the target may hold a copy it hasn't started. Drop it.
 * - `completing`: the lead belongs to the target. Tell it to start.
 * - `releasing`: this machine holds the copy. Start it once the source lets go.
 * - `superseding`: the lead was taken back without its source. Tell the source to let go.
 */
const HandoffStep = Schema.Union([
  Schema.Struct({ phase: Schema.Literal("staging") }),
  Schema.Struct({
    phase: Schema.Literal("completing"),
    queued: Schema.Array(HandoffQueuedMessage),
    duties: LeadDuties,
    cwd: Schema.String,
    runtime: ThreadRuntime,
    summary: Schema.String,
  }),
  Schema.Struct({
    phase: Schema.Literal("releasing"),
    remoteThreadId: ThreadId,
    release: HandoffReleaseInput,
  }),
  Schema.Struct({
    phase: Schema.Literal("superseding"),
    remoteThreadId: ThreadId,
    release: HandoffReleaseInput,
    resumed: ResumedDuties,
  }),
]);
export type HandoffStep = typeof HandoffStep.Type;

const LeadHandoff = Schema.Struct({
  handoffId: EnvironmentHandoffId,
  threadId: ThreadId,
  environmentId: EnvironmentId,
  environmentName: Schema.String,
  attempts: Schema.Number,
  step: HandoffStep,
});
export type LeadHandoff = typeof LeadHandoff.Type;

const Payload = Schema.fromJsonString(
  Schema.Struct({ environmentName: Schema.String, step: HandoffStep }),
);
const encodePayload = Schema.encodeSync(Payload);
const decodeRow = Schema.decodeUnknownSync(
  Schema.Struct({
    handoff_id: EnvironmentHandoffId,
    thread_id: ThreadId,
    environment_id: EnvironmentId,
    payload_json: Payload,
    attempts: Schema.Number,
  }),
);

/** Longer than an import can take, so a live move never has its own copy dropped. */
const STAGING_GRACE_MS = 5 * 60_000;
const RETRY_DELAYS_SECONDS = [2, 5, 15, 30, 60, 120, 240];
const MAX_RETRY_SECONDS = 300;

const rowToHandoff = (raw: unknown): LeadHandoff => {
  const row = decodeRow(raw);

  return {
    handoffId: row.handoff_id,
    threadId: row.thread_id,
    environmentId: row.environment_id,
    environmentName: row.payload_json.environmentName,
    attempts: row.attempts,
    step: row.payload_json.step,
  };
};

export const saveHandoffStep = (
  db: Database,
  handoffId: EnvironmentHandoffId,
  threadId: ThreadId,
  environment: EnvironmentBinding,
  step: HandoffStep,
): LeadHandoff => {
  const now = Date.now();
  const due = step.phase === "staging" ? now + STAGING_GRACE_MS : now;
  db.query(
    `INSERT INTO lead_handoffs
       (handoff_id, thread_id, environment_id, phase, payload_json, next_attempt_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(handoff_id) DO UPDATE SET phase = excluded.phase, attempts = 0,
       payload_json = excluded.payload_json, next_attempt_at = excluded.next_attempt_at`,
  ).run(
    handoffId,
    threadId,
    environment.id,
    step.phase,
    encodePayload({ environmentName: environment.name, step }),
    new Date(due).toISOString(),
    new Date(now).toISOString(),
  );

  return {
    handoffId,
    threadId,
    environmentId: environment.id,
    environmentName: environment.name,
    attempts: 0,
    step,
  };
};

export const forgetHandoff = (db: Database, handoffId: EnvironmentHandoffId): void => {
  db.query("DELETE FROM lead_handoffs WHERE handoff_id = ?").run(handoffId);
};

export const readHandoff = (db: Database, handoffId: EnvironmentHandoffId): LeadHandoff | null => {
  const row = db.query("SELECT * FROM lead_handoffs WHERE handoff_id = ?").get(handoffId);

  return row ? rowToHandoff(row) : null;
};

export const listHandoffsOf = (db: Database, threadId: ThreadId): ReadonlyArray<LeadHandoff> =>
  db
    .query("SELECT * FROM lead_handoffs WHERE thread_id = ? ORDER BY created_at")
    .all(threadId)
    .map(rowToHandoff);

export const listDueHandoffs = (db: Database): ReadonlyArray<LeadHandoff> =>
  db
    .query("SELECT * FROM lead_handoffs WHERE next_attempt_at <= ? ORDER BY next_attempt_at")
    .all(new Date().toISOString())
    .map(rowToHandoff);

export const postponeHandoff = (db: Database, handoff: LeadHandoff, error: string): void => {
  const seconds = RETRY_DELAYS_SECONDS[handoff.attempts] ?? MAX_RETRY_SECONDS;
  db.query(
    `UPDATE lead_handoffs SET attempts = attempts + 1, last_error = ?, next_attempt_at = ?
     WHERE handoff_id = ?`,
  ).run(error, new Date(Date.now() + seconds * 1000).toISOString(), handoff.handoffId);
};

/** What waited for this lead to be here can go on. */
export const resumeHandoffsOf = (db: Database, threadId: ThreadId): void => {
  db.query("UPDATE lead_handoffs SET next_attempt_at = ? WHERE thread_id = ?").run(
    new Date().toISOString(),
    threadId,
  );
};

/** A restart ends whatever move was being staged, so its copy can go right away. */
export const expireStagedHandoffs = (db: Database): void => {
  db.query("UPDATE lead_handoffs SET next_attempt_at = ? WHERE phase = 'staging'").run(
    new Date().toISOString(),
  );
};
