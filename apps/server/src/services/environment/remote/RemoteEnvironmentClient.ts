import {
  EnvironmentCapabilities,
  type EnvironmentId,
  type HandoffImportInput,
  HandoffExportResult,
  HandoffImportedResult,
  type HandoffQueuedMessage,
  type InboundDelegationInput,
  InboundDelegationResult,
  type OrchestrateInput,
  OrchestrateResult,
  type ProjectTarget,
  type ProviderKind,
  RemoteWorkerSnapshot,
  ResolveProjectResult,
} from "@scuttle/contracts";
import type { AgentDelegationId, ThreadId } from "@scuttle/shared/ids";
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
const handoff = (threadId: ThreadId, action: "export" | "complete" | "abort") =>
  `/api/threads/${encodeURIComponent(threadId)}/handoff-${action}`;

const make = Effect.gen(function* () {
  const { call, request } = yield* EnvironmentTransport;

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
  ) {
    return yield* call(
      id,
      {
        method: "POST",
        path: "/api/threads/orchestrate",
        body: input,
        ...(input.tool === "scuttle_thread_wait" ? { timeoutMs: 100_000 } : {}),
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
  ) {
    return yield* call(
      id,
      { method: "POST", timeoutMs: HANDOFF_TIMEOUT_MS, path: handoff(threadId, "export") },
      HandoffExportResult,
    );
  });

  const completeHandoff = Effect.fn("RemoteEnvironmentClient.completeHandoff")(function* (
    id: EnvironmentId,
    threadId: ThreadId,
    queued: ReadonlyArray<HandoffQueuedMessage>,
  ) {
    yield* request(id, {
      method: "POST",
      timeoutMs: HANDOFF_TIMEOUT_MS,
      path: handoff(threadId, "complete"),
      body: { queued },
    });
  });

  const abortHandoff = Effect.fn("RemoteEnvironmentClient.abortHandoff")(function* (
    id: EnvironmentId,
    threadId: ThreadId,
  ) {
    yield* request(id, {
      method: "POST",
      timeoutMs: HANDOFF_TIMEOUT_MS,
      path: handoff(threadId, "abort"),
    });
  });

  return {
    getCapabilities,
    resolveProject,
    orchestrate,
    startInboundDelegation,
    listInboundDelegations,
    cancelInboundDelegation,
    importHandoff,
    exportHandoff,
    completeHandoff,
    abortHandoff,
  };
});

export class RemoteEnvironmentClient extends Context.Service<
  RemoteEnvironmentClient,
  Effect.Success<typeof make>
>()("scuttle/server/RemoteEnvironmentClient") {}

export const layer = Layer.effect(RemoteEnvironmentClient, make);
