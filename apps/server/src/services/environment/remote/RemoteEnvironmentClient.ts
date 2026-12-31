import {
  EnvironmentCapabilities,
  type EnvironmentId,
  EnvironmentMovePreview,
  type ForwardedWebhook,
  type HandoffAbortInput,
  type HandoffCompleteInput,
  type HandoffExportInput,
  HandoffExportResult,
  HandoffImportedResult,
  type HandoffImportInput,
  type HandoffReleaseInput,
  HandoffReleaseResult,
  type InboundDelegationInput,
  InboundDelegationResult,
  type OrchestrateInput,
  OrchestrateResult,
  type ProjectTarget,
  type ProviderKind,
  RemoteWorkerSnapshot,
  type RespondApprovalInput,
  ResolveProjectResult,
  ScheduledTaskRun,
} from "@scuttle/contracts";
import type { AgentDelegationId, ApprovalId, ScheduledTaskId, ThreadId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { EnvironmentTransport } from "./EnvironmentTransport.ts";

type CapabilitiesQuery = {
  readonly callerProviderKind?: ProviderKind;
  readonly providerId?: string;
  readonly modelQuery?: string;
  readonly includeUnavailable?: boolean;
};

type Query = Readonly<Record<string, string | boolean | undefined>>;

const withQuery = (path: string, query: Query) => {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined) params.set(name, String(value));
  }

  return params.size ? `${path}?${params}` : path;
};

const inbound = "/api/threads/inbound-delegations";
const HANDOFF_TIMEOUT_MS = 120_000;

/** Every step but the export can be repeated, so a dropped connection tries another route. */
const handoffRequest = (
  threadId: ThreadId,
  action: "export" | "release" | "complete" | "abort",
  body: { readonly handoffId: string },
) =>
  ({
    method: "POST",
    path: `/api/threads/${encodeURIComponent(threadId)}/handoff-${action}`,
    timeoutMs: HANDOFF_TIMEOUT_MS,
    idempotent: action !== "export",
    body,
  }) as const;

const make = Effect.gen(function* () {
  const { call, request, self } = yield* EnvironmentTransport;

  const getCapabilities = Effect.fn("RemoteEnvironmentClient.getCapabilities")(function* (
    id: EnvironmentId,
    query: CapabilitiesQuery = {},
  ) {
    return yield* call(
      id,
      { method: "GET", path: withQuery("/api/capabilities", query) },
      EnvironmentCapabilities,
    );
  });

  const resolveProject = Effect.fn("RemoteEnvironmentClient.resolveProject")(function* (
    id: EnvironmentId,
    target: ProjectTarget,
  ) {
    return yield* call(
      id,
      { method: "POST", path: "/api/projects/resolve", body: { target } },
      ResolveProjectResult,
    );
  });

  const orchestrate = Effect.fn("RemoteEnvironmentClient.orchestrate")(function* (
    id: EnvironmentId,
    input: OrchestrateInput,
    options?: { readonly idempotent?: boolean; readonly requestId?: string },
  ) {
    return yield* call(
      id,
      {
        method: "POST",
        path: "/api/threads/orchestrate",
        body: input,
        ...(input.tool === "scuttle_thread_wait" ? { timeoutMs: 100_000 } : {}),
        ...(options?.idempotent === true ? { idempotent: true } : {}),
        ...(options?.requestId === undefined ? {} : { requestId: options.requestId }),
      },
      OrchestrateResult,
    );
  });

  const startInboundDelegation = Effect.fn("RemoteEnvironmentClient.startInboundDelegation")(
    function* (id: EnvironmentId, input: InboundDelegationInput) {
      return yield* call(
        id,
        {
          method: "POST",
          path: inbound,
          body: input,
          idempotent: true,
          requestId: input.requestId,
        },
        InboundDelegationResult,
      );
    },
  );

  const listInboundDelegations = Effect.fn("RemoteEnvironmentClient.listInboundDelegations")(
    function* (id: EnvironmentId, query: Query = {}) {
      return yield* call(
        id,
        { method: "GET", path: withQuery(inbound, query) },
        Schema.Array(RemoteWorkerSnapshot),
      );
    },
  );

  const cancelInboundDelegation = Effect.fn("RemoteEnvironmentClient.cancelInboundDelegation")(
    function* (id: EnvironmentId, delegationId: AgentDelegationId, reason?: string) {
      return yield* call(
        id,
        {
          method: "POST",
          path: `${inbound}/${encodeURIComponent(delegationId)}/cancel`,
          body: { reason },
        },
        RemoteWorkerSnapshot,
      );
    },
  );

  const previewMove = Effect.fn("RemoteEnvironmentClient.previewMove")(function* (
    id: EnvironmentId,
    threadId: ThreadId,
  ) {
    const path = `/api/threads/${encodeURIComponent(threadId)}/environment-move`;
    return yield* call(id, { method: "GET", path }, EnvironmentMovePreview);
  });

  const respondApproval = Effect.fn("RemoteEnvironmentClient.respondApproval")(function* (
    id: EnvironmentId,
    threadId: ThreadId,
    approvalId: ApprovalId,
    body: RespondApprovalInput,
  ) {
    const path = `/api/threads/${encodeURIComponent(threadId)}/approvals/${encodeURIComponent(approvalId)}`;
    yield* request(id, { method: "POST", path, body });
  });

  const importHandoff = Effect.fn("RemoteEnvironmentClient.importHandoff")(function* (
    id: EnvironmentId,
    input: HandoffImportInput,
  ) {
    return yield* call(
      id,
      {
        method: "POST",
        path: "/api/threads/handoff-import",
        body: input,
        idempotent: true,
        requestId: input.handoffId,
        timeoutMs: HANDOFF_TIMEOUT_MS,
      },
      HandoffImportedResult,
    );
  });

  const exportHandoff = Effect.fn("RemoteEnvironmentClient.exportHandoff")(function* (
    id: EnvironmentId,
    threadId: ThreadId,
    input: HandoffExportInput,
  ) {
    return yield* call(id, handoffRequest(threadId, "export", input), HandoffExportResult);
  });

  const releaseHandoff = Effect.fn("RemoteEnvironmentClient.releaseHandoff")(function* (
    id: EnvironmentId,
    threadId: ThreadId,
    input: HandoffReleaseInput,
  ) {
    return yield* call(id, handoffRequest(threadId, "release", input), HandoffReleaseResult);
  });

  const completeHandoff = Effect.fn("RemoteEnvironmentClient.completeHandoff")(function* (
    id: EnvironmentId,
    threadId: ThreadId,
    input: HandoffCompleteInput,
  ) {
    yield* request(id, handoffRequest(threadId, "complete", input));
  });

  const abortHandoff = Effect.fn("RemoteEnvironmentClient.abortHandoff")(function* (
    id: EnvironmentId,
    threadId: ThreadId,
    input: HandoffAbortInput,
  ) {
    yield* request(id, handoffRequest(threadId, "abort", input));
  });

  const forwardWebhook = Effect.fn("RemoteEnvironmentClient.forwardWebhook")(function* (
    id: EnvironmentId,
    taskId: ScheduledTaskId,
    webhook: ForwardedWebhook,
  ) {
    return yield* call(
      id,
      {
        method: "POST",
        path: `/api/schedules/${encodeURIComponent(taskId)}/webhook/deliver`,
        body: webhook,
        idempotent: true,
        requestId: webhook.runId,
      },
      ScheduledTaskRun,
    );
  });

  return {
    self,
    getCapabilities,
    resolveProject,
    orchestrate,
    startInboundDelegation,
    listInboundDelegations,
    cancelInboundDelegation,
    previewMove,
    respondApproval,
    importHandoff,
    exportHandoff,
    releaseHandoff,
    completeHandoff,
    abortHandoff,
    forwardWebhook,
  };
});

export class RemoteEnvironmentClient extends Context.Service<
  RemoteEnvironmentClient,
  Effect.Success<typeof make>
>()("scuttle/server/RemoteEnvironmentClient") {}

export const layer = Layer.effect(RemoteEnvironmentClient, make);
