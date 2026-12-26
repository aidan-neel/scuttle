import type { Database } from "bun:sqlite";
import {
  type EnvironmentBinding,
  type LeadLinkReply,
  type LeadLinkRequest,
  OrchestrateInput,
  RespondApprovalInput,
} from "@scuttle/contracts";
import { AgentDelegationId, ApprovalId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { ThreadService } from "../../ThreadService.ts";
import {
  cancelInboundDelegation,
  InboundError,
  listInboundDelegations,
  orchestrateRemoteTool,
} from "./inboundDelegations.ts";
import { ANSWER_APPROVAL, CANCEL_WORKER, LIST_WORKERS, USE_TASK_TOOL } from "./leadLinkPaths.ts";

const Cancel = Schema.Struct({ reason: Schema.optionalKey(Schema.String) });
const refused = () =>
  new InboundError({ status: 404, message: "That worker doesn't belong to this lead." });

const requireOwned = (
  db: Database,
  origin: string,
  column: "id" | "child_thread_id",
  value: string,
) =>
  db
    .query(
      `SELECT 1 FROM inbound_delegations i JOIN agent_delegations d ON d.id = i.delegation_id
       WHERE i.origin_environment_id = ? AND d.${column} = ?`,
    )
    .get(origin, value)
    ? Effect.void
    : Effect.fail(refused());

const handle = Effect.fn("LeadLink.handle")(function* (
  db: Database,
  lead: EnvironmentBinding,
  { method, path, body }: LeadLinkRequest,
) {
  if (method === "GET" && LIST_WORKERS.test(path)) {
    const requestId = new URL(path, "http://lead.invalid").searchParams.get("requestId");
    return yield* listInboundDelegations({ origin: lead.id, ...(requestId ? { requestId } : {}) });
  }

  const canceled = CANCEL_WORKER.exec(path)?.[1];
  if (method === "POST" && canceled) {
    const id = AgentDelegationId.make(decodeURIComponent(canceled));
    yield* requireOwned(db, lead.id, "id", id);
    const { reason } = yield* Schema.decodeUnknownEffect(Cancel)(body ?? {});
    return yield* cancelInboundDelegation(id, reason);
  }

  const [, threadId, approvalId] = ANSWER_APPROVAL.exec(path) ?? [];
  if (method === "POST" && threadId && approvalId) {
    const child = ThreadId.make(decodeURIComponent(threadId));
    yield* requireOwned(db, lead.id, "child_thread_id", child);
    const answer = yield* Schema.decodeUnknownEffect(RespondApprovalInput)(body);
    const id = ApprovalId.make(decodeURIComponent(approvalId));
    yield* (yield* ThreadService).respondApproval(child, id, answer);
    return null;
  }

  if (method === "POST" && USE_TASK_TOOL.test(path)) {
    const input = yield* Schema.decodeUnknownEffect(OrchestrateInput)(body);
    if (!input.tool.startsWith("scuttle_task_")) return yield* refused();
    const caller = { ...input.caller, environment: lead };
    return yield* orchestrateRemoteTool({ ...input, caller });
  }

  return yield* refused();
});

/** Answers one request from the machine a lead moved to, limited to that lead's own workers. */
export const answerLeadRequest = (
  db: Database,
  lead: EnvironmentBinding,
  request: LeadLinkRequest,
) =>
  handle(db, lead, request).pipe(
    Effect.match({
      onSuccess: (body): LeadLinkReply => ({ id: request.id, status: 200, body }),
      onFailure: (error): LeadLinkReply => ({
        id: request.id,
        status: error instanceof InboundError ? error.status : 400,
        body: { error: error.message },
      }),
    }),
  );
