import type { Database } from "bun:sqlite";
import {
  CLOUD_AGENT_ITEMS_MAX,
  type CloudAgent,
  type EnvironmentBinding,
  type EnvironmentHandoff,
  type EnvironmentHandoffId,
  type EnvironmentId,
  type HandoffQueuedMessage,
  type LeadCrew,
  type LeadDuties,
  type LeadRecord,
  type ModelSelection,
  type Project,
  type RemoteWorkerSnapshot,
  type Thread,
  type ThreadRuntime,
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
import { readDuties, replaceDuties } from "./leadDuties.ts";
import { handoffQueue, restoreHandoffQueue, shelveQueue } from "./threadHost.ts";

const CLEAR_PENDING = `pending_environment_at = NULL, pending_environment_id = NULL,
  pending_environment_name = NULL, pending_environment_request_id = NULL`;

export const setVersion = (db: Database, threadId: ThreadId, version: number) => {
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
  readonly duties: LeadDuties;
}

/** Turns this machine's copy into a pointer. Call inside a transaction that checked it is idle. */
export const departLead = (db: Database, departure: Departure): Departed => {
  const { thread, handoffId, to, toThreadId, toCwd, summary, origin, link } = departure;
  const depth = delegationDepth(db, thread.id);
  const queued = handoffQueue(db, thread.id);
  const duties = readDuties(db, thread.id);
  shelveQueue(db, thread.id);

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

  return { handoff, queued, workers, duties };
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
  readonly duties: LeadDuties;
}

export interface Arrived {
  readonly thread: Thread;
  readonly handoff: EnvironmentHandoff;
  readonly crew: CrewAdoption;
}

/**
 * Drops what the agent no longer has. This machine's rows are a leftover of an earlier stay, and
 * the record is the whole agent unless it reached the item limit.
 */
const dropLeftovers = (db: Database, { id, memories, issues }: CloudAgent) => {
  if (memories.length < CLOUD_AGENT_ITEMS_MAX) {
    db.query(
      `DELETE FROM agent_memories WHERE agent_id = ? AND superseded_at IS NULL
       AND id NOT IN (SELECT value FROM json_each(?))`,
    ).run(id, JSON.stringify(memories.map((memory) => memory.id)));
  }
  db.query(
    `DELETE FROM agent_issues WHERE agent_id = ?1 AND id NOT IN (SELECT value FROM json_each(?2))
     AND (?3 OR key IN (SELECT value FROM json_each(?4)))`,
  ).run(
    id,
    JSON.stringify(issues.map((issue) => issue.id)),
    Number(issues.length < CLOUD_AGENT_ITEMS_MAX),
    JSON.stringify(issues.map((issue) => issue.key)),
  );
};

/** Starts the lead on this machine: its history, agent, queue, schedules and workers. */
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
    if (record.agent) {
      dropLeftovers(db, record.agent);
      materializeCloudAgent(db, record.agent, place.project);
    }

    const now = new Date().toISOString();
    db.query(
      `UPDATE threads SET active_summary = ?, cwd = ?, runtime = ?, worktree_path = ?,
         ${CLEAR_PENDING}, updated_at = ? WHERE id = ?`,
    ).run(summary, place.cwd, place.runtime, place.worktreePath, now, thread.id);
    setVersion(db, thread.id, record.thread.bindingVersion);
    restoreHandoffQueue(db, thread.id, arrival.queued);
    replaceDuties(db, thread, arrival.duties);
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

class Rehearsed extends Error {
  constructor(readonly fits: boolean) {
    super("Rolled back a rehearsed arrival.");
  }
}

/** Whether `arrival` could start here, tried for real and undone. Throws what a start would. */
export const canArrive = (db: Database, arrival: Arrival): boolean => {
  try {
    db.transaction(() => {
      throw new Rehearsed(arriveLead(db, arrival) !== null);
    })();
  } catch (error) {
    if (error instanceof Rehearsed) return error.fits;
    throw error;
  }
  return false;
};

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
