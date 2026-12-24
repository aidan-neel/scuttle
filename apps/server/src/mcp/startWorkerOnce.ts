import type { Database } from "bun:sqlite";
import type { AgentDelegation } from "@scuttle/contracts";
import { omitUndefined } from "@scuttle/shared/object";
import {
  findPendingDispatch,
  findRepeatedWorker,
  trackDispatch,
  type DispatchRequest,
} from "../services/agent/workerDispatches.ts";
import { readDelegationByDelegationId } from "../services/agent/agentWorkStore.ts";
import { AgentServiceError } from "../services/agent/errors.ts";
import { decodeDelegateTaskArgs, wantsSeats } from "./delegateTaskArgs.ts";
import { linkedIssueRef, threadLocation } from "./delegationRows.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";

const SAME_REQUEST_NOTE =
  "You already started this worker with the same title and brief, so no new one was started. To start a second one on purpose, pass allowSecondWorker: true.";

const projectMachine = (db: Database, projectId: string) =>
  db
    .query<{ readonly environment_id: string | null }, [string]>(
      "SELECT environment_id FROM projects WHERE id = ?",
    )
    .get(projectId)?.environment_id ?? null;

const describeExisting = (db: Database, worker: AgentDelegation, note: string) => ({
  existing: true,
  note,
  delegationId: worker.id,
  childThreadId: worker.childThreadId,
  status: worker.status,
  title: worker.title,
  link: worker.link,
  providerId: worker.modelSelection.providerId,
  model: worker.modelSelection.model,
  ...threadLocation(db, worker.childThreadId),
  ...omitUndefined({
    key: worker.key,
    queue: worker.queue,
    effort: worker.modelSelection.effort,
    remote: worker.remote,
    issue: linkedIssueRef(db, worker.agentId, worker.issueId),
  }),
});

/** Answers with the issue's active worker when the service refused to start a second one. */
const orIssueWorker = async (db: Database, start: () => Promise<unknown>): Promise<unknown> => {
  try {
    return await start();
  } catch (error) {
    if (!(error instanceof AgentServiceError) || !error.existingWorkerId) throw error;
    const worker = readDelegationByDelegationId(db, error.existingWorkerId);
    if (worker === null) throw error;
    return describeExisting(db, worker, error.message);
  }
};

/** Runs a scuttle_delegate_task call, unless it repeats one whose worker is still active. */
export const makeStartWorkerOnce =
  (db: Database, selfEnvironmentId: () => Promise<string | null>) =>
  async (
    session: McpSessionContext,
    args: Record<string, unknown>,
    start: () => Promise<unknown>,
  ): Promise<unknown> => {
    const input = decodeDelegateTaskArgs(args);
    const machine =
      (input.projectId ? projectMachine(db, input.projectId) : null) ?? input.environmentId ?? null;
    const request: DispatchRequest = {
      parentThreadId: session.threadId,
      title: input.title,
      brief: input.brief,
      seats: wantsSeats(input),
      environmentId: machine === (await selfEnvironmentId()) ? null : machine,
      projectId: input.projectId,
      issueId: input.issueId,
      allowSecondWorker: input.allowSecondWorker,
    };
    if (request.seats) return trackDispatch(db, request, start);

    const pending = findPendingDispatch(db, request);
    if (pending)
      return { ...Object(await pending.result), existing: true, note: SAME_REQUEST_NOTE };

    const worker = input.allowSecondWorker ? undefined : findRepeatedWorker(db, request);
    return worker
      ? describeExisting(db, worker, SAME_REQUEST_NOTE)
      : trackDispatch(db, request, () => orIssueWorker(db, start));
  };
