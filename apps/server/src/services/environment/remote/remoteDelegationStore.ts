import type { Database } from "bun:sqlite";
import * as C from "@scuttle/contracts";
import { AgentDelegationId, AgentId, AgentIssueId, ThreadId } from "@scuttle/shared/ids";
import { omitUndefined } from "@scuttle/shared/object";
import * as Schema from "effect/Schema";
import {
  ACTIVE_STATUS_SQL,
  insertDelegation,
  nextIssueKey,
  readDelegationByChildThreadId,
  readDelegationByDelegationId,
} from "../../agent/agentWorkStore.ts";
import { insertThreadRow, readThreadById } from "../../threadStore.ts";
import { applySnapshot } from "./applySnapshot.ts";

export type RemoteDelegation = C.AgentDelegation & { readonly remote: C.RemoteWorkerRef };

export const readRemoteDelegationById = (db: Database, id: string): RemoteDelegation | null => {
  const delegation = readDelegationByDelegationId(db, id);

  return delegation?.remote ? { ...delegation, remote: delegation.remote } : null;
};

/** The mirrored delegation of a worker's thread, when that worker runs on another machine. */
export const readRemoteWorker = (db: Database, childThreadId: string): RemoteDelegation | null => {
  const delegation = readDelegationByChildThreadId(db, childThreadId);

  return delegation ? readRemoteDelegationById(db, delegation.id) : null;
};

const listLive = (db: Database, environment?: C.EnvironmentId) =>
  db
    .query<{ id: string }, [string | null]>(
      `SELECT id FROM agent_delegations WHERE environment_id IS NOT NULL
      AND (?1 IS NULL OR environment_id = ?1) AND status IN ${ACTIVE_STATUS_SQL}`,
    )
    .all(environment ?? null)
    .map(({ id }) => readRemoteDelegationById(db, id)!);

export const listLiveRemoteDelegationsByEnv = (db: Database, id: C.EnvironmentId) =>
  listLive(db, id);

export const listAllLiveRemoteDelegations = (db: Database) => listLive(db);

const PendingRequest = Schema.Struct({
  requestId: Schema.String,
  parentThreadId: ThreadId,
  agentId: Schema.optionalKey(AgentId),
  issueId: Schema.optionalKey(AgentIssueId),
  batchId: Schema.optionalKey(Schema.String),
  title: Schema.optionalKey(Schema.String),
  environment: C.EnvironmentBinding,
  origin: Schema.String,
});

export type PendingRequest = typeof PendingRequest.Type;

const decodeRequest = Schema.decodeUnknownSync(Schema.fromJsonString(PendingRequest));

export const listPendingRemoteRequests = (db: Database) =>
  db
    .query<{ payload_json: string }, []>(
      "SELECT payload_json FROM remote_requests WHERE kind = 'delegate' ORDER BY created_at",
    )
    .all()
    .map((row) => decodeRequest(row.payload_json));

export const saveRemoteRequest = (db: Database, request: PendingRequest) =>
  db
    .query(`INSERT INTO remote_requests
    (request_id, kind, environment_id, source_thread_id, payload_json, created_at)
    VALUES (?, 'delegate', ?, ?, ?, ?)`)
    .run(
      request.requestId,
      request.environment.id,
      request.parentThreadId,
      JSON.stringify(request),
      new Date().toISOString(),
    );

export const deleteRemoteRequest = (db: Database, requestId: string) =>
  db.query("DELETE FROM remote_requests WHERE kind = 'delegate' AND request_id = ?").run(requestId);

interface WorkerIdentity {
  readonly id: AgentDelegationId;
  readonly childThreadId: ThreadId;
  readonly key: string;
  readonly issueId?: AgentIssueId | undefined;
}

type Batch = Omit<PendingRequest, "origin"> & {
  readonly workers: ReadonlyArray<C.RemoteWorkerSnapshot>;
  /** Names each mirrored worker. New workers get fresh ids and the next key. */
  readonly identify?: (worker: C.RemoteWorkerSnapshot) => WorkerIdentity;
};

export const insertRemoteDelegationBatch = (db: Database, input: Batch) =>
  db.transaction(() => {
    const parent = readThreadById(db, input.parentThreadId);
    if (!parent) throw new Error("The delegating thread was deleted.");

    const now = new Date().toISOString();
    const { environment, agentId, requestId } = input;
    const identify =
      input.identify ??
      (() => ({
        id: AgentDelegationId.make(crypto.randomUUID()),
        childThreadId: ThreadId.make(crypto.randomUUID()),
        key: nextIssueKey(db, parent.projectId, parent.projectName),
        issueId: input.issueId,
      }));
    const results = input.workers.map((worker, seatIndex) => {
      const { id, childThreadId, key, issueId } = identify(worker);
      insertThreadRow(db, {
        ...worker.thread,
        id: childThreadId,
        projectId: parent.projectId,
        projectName: parent.projectName,
        environment,
        spawned: true,
        now,
      });
      db.query("UPDATE threads SET remote_thread_id = ? WHERE id = ?").run(
        worker.thread.id,
        childThreadId,
      );

      const { role, kind, title, brief, modelSelection, bounceCount, maxBounces } =
        worker.delegation;
      insertDelegation(
        db,
        {
          id,
          parentThreadId: parent.id,
          childThreadId,
          key,
          role,
          kind,
          title,
          brief,
          modelSelection,
          starting: false,
          bounceCount,
          maxBounces,
          ...omitUndefined({ agentId, issueId }),
          status: "running",
          createdAt: now,
        },
        input.batchId,
      );
      db.query(`UPDATE agent_delegations SET environment_id = ?, environment_name = ?,
        remote_delegation_id = ?, remote_thread_id = ? WHERE id = ?`).run(
        environment.id,
        environment.name,
        worker.delegation.id,
        worker.thread.id,
        id,
      );
      db.query(`INSERT INTO remote_delegation_mirror
        (delegation_id, request_id, seat_index, sync_json) VALUES (?, ?, ?, ?)`).run(
        id,
        requestId,
        seatIndex,
        JSON.stringify({ kind: "live", at: now }),
      );

      return applySnapshot(db, id, worker, 0, 0)!;
    });
    deleteRemoteRequest(db, requestId);

    return results;
  })();
