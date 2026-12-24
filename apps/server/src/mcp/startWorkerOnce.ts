import type { Database } from "bun:sqlite";
import type { AgentDelegation } from "@scuttle/contracts";
import { omitUndefined } from "@scuttle/shared/object";
import {
  findPendingDispatch,
  findRepeatedWorker,
  trackDispatch,
  type DispatchRequest,
} from "../services/agent/workerDispatches.ts";
import { decodeDelegateTaskArgs, wantsSeats } from "./delegateTaskArgs.ts";
import { linkedIssueRef, threadLocation } from "./delegationRows.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";

const EXISTING = {
  existing: true,
  note: "You already started this worker with the same title and brief, so no new one was started. To run a second one on purpose, change its title or brief.",
} as const;

const projectMachine = (db: Database, projectId: string) =>
  db
    .query<{ readonly environment_id: string | null }, [string]>(
      "SELECT environment_id FROM projects WHERE id = ?",
    )
    .get(projectId)?.environment_id ?? null;

const describeExisting = (db: Database, worker: AgentDelegation) => ({
  ...EXISTING,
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
    };
    if (request.seats) return trackDispatch(db, request, start);

    const pending = findPendingDispatch(db, request);
    if (pending) return { ...Object(await pending.result), ...EXISTING };

    const worker = findRepeatedWorker(db, request);
    return worker ? describeExisting(db, worker) : trackDispatch(db, request, start);
  };
