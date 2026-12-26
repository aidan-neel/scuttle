import type { Database } from "bun:sqlite";
import {
  type EnvironmentBinding,
  type EnvironmentHandoffId,
  EnvironmentId,
  isActiveDelegationStatus,
  type LeadCrew,
  type RemoteWorkerSnapshot,
  type Thread,
} from "@scuttle/contracts";
import { AgentDelegationId, ThreadId } from "@scuttle/shared/ids";
import { readAgentByPrimaryThreadId } from "../../agent/agentStore.ts";
import { ACTIVE_STATUS_SQL, nextIssueKey, readIssueById } from "../../agent/agentWorkStore.ts";
import { forgetFinalWakeup, forgetOwedWakeup, oweWakeup } from "../../agent/owedWakeupStore.ts";
import type { SnapshotChange } from "./applySnapshot.ts";
import { insertRemoteDelegationBatch } from "./remoteDelegationStore.ts";
import { readWorkerSnapshot } from "./workerSnapshot.ts";

const rowExists = (db: Database, sql: string, ...params: string[]) =>
  db.query<unknown, string[]>(sql).get(...params) !== null;

/** The lead's workers that still run, or settled without the lead hearing about it. */
export const readCrew = (db: Database, threadId: ThreadId): ReadonlyArray<RemoteWorkerSnapshot> =>
  db
    .query<{ id: string }, [string]>(
      `SELECT id FROM agent_delegations WHERE parent_thread_id = ?
       AND (status IN ${ACTIVE_STATUS_SQL} OR (parent_notified_at IS NULL
         AND (status != 'canceled' OR interrupted_at IS NOT NULL)))
       ORDER BY created_at, rowid`,
    )
    .all(threadId)
    .flatMap(({ id }) => readWorkerSnapshot(db, id) ?? []);

export const isMirrored = (db: Database, from: EnvironmentBinding, delegationId: string) =>
  rowExists(
    db,
    "SELECT 1 FROM agent_delegations WHERE environment_id = ? AND remote_delegation_id = ?",
    from.id,
    delegationId,
  );

/** Drops a mirrored worker without the delete trigger canceling the real one. */
const dropMirror = (db: Database, delegationId: string, childThreadId: string) => {
  db.query("UPDATE agent_delegations SET status = 'completed' WHERE id = ?").run(delegationId);
  db.query("DELETE FROM agent_delegations WHERE id = ?").run(delegationId);
  db.query("DELETE FROM threads WHERE id = ? AND remote_thread_id IS NOT NULL").run(childThreadId);
};

export interface CrewRelease {
  readonly thread: Thread;
  readonly to: EnvironmentBinding;
  readonly toThreadId: ThreadId;
  /** How the lead's machine names itself when it asks for these workers. */
  readonly origin: string;
  /** Set when this machine must keep a connection open to the lead's machine. */
  readonly link: EnvironmentId | null;
  readonly handoffId: EnvironmentHandoffId;
  readonly depth: number;
}

/** Gives the workers of a thread that stood in for a lead to the lead's own thread. */
const mergeParent = (db: Database, standIn: string, threadId: ThreadId) => {
  for (const table of ["agent_delegations", "agent_delegation_questions"]) {
    db.query(`UPDATE ${table} SET parent_thread_id = ? WHERE parent_thread_id = ?`).run(
      threadId,
      standIn,
    );
  }
  db.query("DELETE FROM threads WHERE id = ?").run(standIn);
};

/** Makes a lead that left answer from its new machine. Call inside the move's transaction. */
export const releaseCrew = (
  db: Database,
  release: CrewRelease,
): ReadonlyArray<RemoteWorkerSnapshot> => {
  const { thread, to, toThreadId, origin, link, handoffId, depth } = release;
  const workers = readCrew(db, thread.id);
  forgetOwedWakeup(db, thread.id);
  forgetFinalWakeup(db, thread.id);

  db.query("DELETE FROM inbound_parents WHERE thread_id = ?").run(thread.id);
  // Workers the lead already sent here from its new machine now share its own thread as parent.
  const earlier = db
    .query<{ thread_id: string }, [string, string, string]>(
      `SELECT thread_id FROM inbound_parents
       WHERE origin_environment_id = ? AND origin_thread_id = ? AND project_id = ?`,
    )
    .get(origin, toThreadId, thread.projectId);
  if (earlier) mergeParent(db, earlier.thread_id, thread.id);

  db.query(`INSERT INTO inbound_parents
    (thread_id, origin_environment_id, origin_thread_id, project_id, caller_provider_kind,
     origin_depth, last_seen_at, handoff_id, link_environment_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    thread.id,
    origin,
    toThreadId,
    thread.projectId,
    thread.modelSelection.providerKind,
    depth,
    new Date().toISOString(),
    handoffId,
    link,
  );

  const insert = db.query(`INSERT OR REPLACE INTO inbound_delegations
    (delegation_id, origin_environment_id, request_id, seat_index) VALUES (?, ?, ?, ?)`);
  workers.forEach((worker, index) => {
    const { id, childThreadId, remote } = worker.delegation;
    if (remote?.environment.id === to.id) dropMirror(db, id, childThreadId);
    else insert.run(id, origin, handoffId, index);
  });

  return workers;
};

export interface CrewAdoption {
  /** Workers on another machine, now mirrored here. */
  readonly mirrored: ReadonlyArray<SnapshotChange>;
  /** Workers that never left this machine, back under their own lead. */
  readonly home: ReadonlyArray<AgentDelegationId>;
}

const keepKey = (db: Database, key: string | undefined, parent: Thread): string => {
  const taken =
    key === undefined ||
    rowExists(db, "SELECT 1 FROM agent_delegations WHERE key = ?", key) ||
    rowExists(db, "SELECT 1 FROM agent_issues WHERE key = ?", key);

  return taken ? nextIssueKey(db, parent.projectId, parent.projectName) : key;
};

/** Brings workers that stayed here back under a lead that returned. */
const bringHome = (db: Database, threadId: ThreadId, unnotified: ReadonlySet<string>) => {
  const rows = db
    .query<{ id: string }, [string]>(
      `SELECT d.id FROM agent_delegations d
       JOIN inbound_delegations i ON i.delegation_id = d.id WHERE d.parent_thread_id = ?`,
    )
    .all(threadId);
  const now = new Date().toISOString();
  for (const { id } of rows) {
    if (!unnotified.has(id)) {
      db.query(
        `UPDATE agent_delegations SET parent_notified_at = COALESCE(parent_notified_at, ?)
         WHERE id = ? AND status NOT IN ${ACTIVE_STATUS_SQL}`,
      ).run(now, id);
    }
    db.query("DELETE FROM inbound_delegations WHERE delegation_id = ?").run(id);
  }
  db.query("DELETE FROM inbound_parents WHERE thread_id = ?").run(threadId);

  return rows.map(({ id }) => AgentDelegationId.make(id));
};

/** Takes back the workers here of a lead whose move away didn't happen or was given up. */
export const reclaimCrew = (db: Database, threadId: ThreadId): CrewAdoption => {
  const unnotified = readCrew(db, threadId).map((worker) => String(worker.delegation.id));

  return { mirrored: [], home: bringHome(db, threadId, new Set(unnotified)) };
};

/** Gives a lead that arrived its workers. Call inside the transaction that starts the lead here. */
export const adoptCrew = (
  db: Database,
  parent: Thread,
  crew: LeadCrew,
  handoffId: EnvironmentHandoffId,
): CrewAdoption => {
  // Workers the lead sent here from its last machine had a stand-in for it as their parent.
  const standIns = db
    .query<{ thread_id: string }, [string, string]>(
      "SELECT thread_id FROM inbound_parents WHERE origin_thread_id = ? AND thread_id != ?",
    )
    .all(parent.id, parent.id);
  for (const { thread_id } of standIns) mergeParent(db, thread_id, parent.id);

  const staysHere = (worker: RemoteWorkerSnapshot) => {
    const ref = worker.delegation.remote;
    return (
      ref !== undefined &&
      rowExists(
        db,
        `SELECT 1 FROM agent_delegations
         WHERE id = ? AND parent_thread_id = ? AND environment_id IS NULL`,
        ref.delegationId,
        parent.id,
      )
    );
  };
  const returning = crew.workers.filter(staysHere);
  const home = bringHome(
    db,
    parent.id,
    new Set(returning.map((worker) => String(worker.delegation.remote?.delegationId))),
  );

  const agent = readAgentByPrimaryThreadId(db, parent.id);
  const away = crew.workers.filter((worker) => !returning.includes(worker));
  for (const { delegation } of away) {
    const stale = db
      .query<{ child_thread_id: string }, [string]>(
        "SELECT child_thread_id FROM agent_delegations WHERE id = ? AND environment_id IS NOT NULL",
      )
      .get(delegation.id);
    if (stale) dropMirror(db, delegation.id, stale.child_thread_id);
  }
  const mirrored = insertRemoteDelegationBatch(db, {
    requestId: handoffId,
    parentThreadId: parent.id,
    environment: crew.environment,
    workers: away,
    ...(agent ? { agentId: agent.id } : {}),
    // The same ids on both machines keep the lead's links and notes valid after the move.
    identify: ({ delegation, thread }) => ({
      id: rowExists(db, "SELECT 1 FROM agent_delegations WHERE id = ?", delegation.id)
        ? AgentDelegationId.make(crypto.randomUUID())
        : delegation.id,
      childThreadId: rowExists(db, "SELECT 1 FROM threads WHERE id = ?", thread.id)
        ? ThreadId.make(crypto.randomUUID())
        : thread.id,
      key: keepKey(db, delegation.key, parent),
      issueId:
        agent && delegation.issueId && readIssueById(db, agent.id, delegation.issueId)
          ? delegation.issueId
          : undefined,
    }),
  });
  if (crew.workers.some(({ delegation }) => !isActiveDelegationStatus(delegation.status))) {
    oweWakeup(db, parent.id);
  }

  return { mirrored, home };
};

export interface LinkedLead extends EnvironmentBinding {
  readonly threadIds: ReadonlyArray<string>;
}

/** Machines this one must stay connected to, because a lead there has workers here. */
export const listLinkedLeads = (db: Database): ReadonlyArray<LinkedLead> => {
  const rows = db
    .query<{ id: string; name: string | null; thread_id: string }, []>(
      `SELECT p.link_environment_id AS id, t.environment_name AS name, p.thread_id
       FROM inbound_parents p JOIN threads t ON t.id = p.thread_id
       WHERE p.link_environment_id IS NOT NULL AND EXISTS (
         SELECT 1 FROM agent_delegations d WHERE d.parent_thread_id = p.thread_id)`,
    )
    .all();

  return [...new Set(rows.map((row) => row.id))].map((id) => {
    const leads = rows.filter((row) => row.id === id);

    return {
      id: EnvironmentId.make(id),
      name: leads[0]?.name ?? id,
      threadIds: leads.map((lead) => lead.thread_id),
    };
  });
};
