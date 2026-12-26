import type { Database } from "bun:sqlite";
import type {
  EnvironmentBinding,
  EnvironmentHandoff,
  EnvironmentHandoffId,
  EnvironmentId,
  HandoffQueuedMessage,
  LeadCrew,
  LeadRecord,
  ModelSelection,
  Project,
  RemoteWorkerSnapshot,
  Thread,
  ThreadRuntime,
} from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import {
  bindingVersion,
  materializeCloudAgent,
  materializeCloudThread,
} from "../../../cloud/cloudFleetMaterialize.ts";
import { delegationDepth } from "../../agent/agentCrew.ts";
import { insertEnvironmentHandoff, readLastTurnId } from "../environmentHandoffStore.ts";
import { readThreadById } from "../../threadStore.ts";
import { adoptCrew, type CrewAdoption, reclaimCrew, releaseCrew } from "./crewHandover.ts";
import { handoffQueue, restoreHandoffQueue } from "./threadHost.ts";

const CLEAR_PENDING = `pending_environment_at = NULL, pending_environment_id = NULL,
  pending_environment_name = NULL, pending_environment_request_id = NULL`;

const setVersion = (db: Database, threadId: ThreadId, version: number) => {
  db.query("UPDATE threads SET binding_version = ? WHERE id = ?").run(version, threadId);
  db.query("UPDATE agents SET binding_version = ? WHERE primary_thread_id = ?").run(
    version,
    threadId,
  );
};

export interface Departure {
  readonly thread: Thread;
  readonly handoffId: EnvironmentHandoffId;
  readonly to: EnvironmentBinding;
  readonly toThreadId: ThreadId;
  readonly toCwd: string;
  readonly summary: string;
  readonly bindingVersion: number;
  readonly origin: string;
  readonly link: EnvironmentId | null;
}

export interface Departed {
  readonly handoff: EnvironmentHandoff;
  readonly queued: ReadonlyArray<HandoffQueuedMessage>;
  readonly workers: ReadonlyArray<RemoteWorkerSnapshot>;
}

/** Turns this machine's copy into a pointer. Call inside a transaction that checked it is idle. */
export const departLead = (db: Database, departure: Departure): Departed => {
  const { thread, handoffId, to, toThreadId, toCwd, summary, origin, link } = departure;
  const depth = delegationDepth(db, thread.id);
  const queued = handoffQueue(db, thread.id);
  db.query("DELETE FROM queued_turns WHERE thread_id = ? AND status = 'queued'").run(thread.id);

  const now = new Date().toISOString();
  db.query(
    `UPDATE threads SET environment_id = ?, environment_name = ?, remote_thread_id = ?, cwd = ?,
       runtime = 'local', active_runtime = NULL, active_summary = ?, status_json = '{"kind":"idle"}',
       ${CLEAR_PENDING}, updated_at = ? WHERE id = ?`,
  ).run(to.id, to.name, toThreadId, toCwd, summary, now, thread.id);
  setVersion(db, thread.id, departure.bindingVersion);

  const workers = releaseCrew(db, { thread, to, toThreadId, origin, link, handoffId, depth });
  const handoff = insertEnvironmentHandoff(db, {
    id: handoffId,
    threadId: thread.id,
    afterTurnId: readLastTurnId(db, thread.id),
    from: null,
    to,
    fromCwd: thread.cwd,
    toCwd,
    summary,
    createdAt: now,
  });

  return { handoff, queued, workers };
};

export interface LeadPlace {
  readonly project: Project;
  readonly cwd: string;
  readonly runtime: ThreadRuntime;
  readonly worktreePath: string | null;
}

export interface Arrival {
  readonly handoffId: EnvironmentHandoffId;
  readonly record: LeadRecord;
  readonly place: LeadPlace;
  readonly modelSelection: ModelSelection;
  readonly from: EnvironmentBinding;
  readonly fromCwd: string;
  readonly summary: string;
  readonly queued: ReadonlyArray<HandoffQueuedMessage>;
  readonly crew: LeadCrew;
}

export interface Arrived {
  readonly thread: Thread;
  readonly handoff: EnvironmentHandoff;
  readonly crew: CrewAdoption;
}

/** Starts the lead on this machine: its history, its agent, its queue and its workers. */
export const arriveLead = (db: Database, arrival: Arrival): Arrived | null =>
  db.transaction(() => {
    const { handoffId, record, place, from, summary } = arrival;
    const saved = { ...record.thread, modelSelection: arrival.modelSelection };
    const thread = materializeCloudThread(
      db,
      { thread: saved, turns: record.turns },
      place.project,
      null,
    );
    if (!thread) return null;
    if (record.agent) materializeCloudAgent(db, record.agent, place.project);

    const now = new Date().toISOString();
    db.query(
      `UPDATE threads SET active_summary = ?, cwd = ?, runtime = ?, worktree_path = ?,
         ${CLEAR_PENDING}, updated_at = ? WHERE id = ?`,
    ).run(summary, place.cwd, place.runtime, place.worktreePath, now, thread.id);
    setVersion(db, thread.id, record.thread.bindingVersion);
    restoreHandoffQueue(db, thread.id, arrival.queued);
    const handoff = insertEnvironmentHandoff(db, {
      id: handoffId,
      threadId: thread.id,
      afterTurnId: readLastTurnId(db, thread.id),
      from,
      to: null,
      fromCwd: arrival.fromCwd,
      toCwd: place.cwd,
      summary,
      createdAt: now,
    });
    const crew = adoptCrew(db, thread, arrival.crew, handoffId);

    return { thread: readThreadById(db, thread.id) ?? thread, handoff, crew };
  })();

export interface Return {
  readonly threadId: ThreadId;
  readonly cwd: string;
  readonly runtime: ThreadRuntime;
  readonly summary: string;
}

/** Takes the lead back from the pointer alone, without what it did on the other machine. */
export const returnLead = (db: Database, back: Return): CrewAdoption => {
  const version = bindingVersion(db, "threads", back.threadId) + 1;
  db.query(
    `UPDATE threads SET environment_id = NULL, environment_name = NULL, remote_thread_id = NULL,
       cwd = ?, runtime = ?, active_runtime = NULL, active_summary = ?,
       session_epoch = session_epoch + 1, provider_session_id = NULL, last_context_hash = NULL,
       ${CLEAR_PENDING}, updated_at = ? WHERE id = ?`,
  ).run(back.cwd, back.runtime, back.summary, new Date().toISOString(), back.threadId);
  setVersion(db, back.threadId, version);

  return reclaimCrew(db, back.threadId);
};
