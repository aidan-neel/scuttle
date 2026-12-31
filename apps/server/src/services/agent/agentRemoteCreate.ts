import type { Database } from "bun:sqlite";
import {
  Agent,
  type EnvironmentBinding,
  type EnvironmentChoice,
  REMOTE_AGENT_CREATE_FEATURE,
  type RemoteAgentCreateArgs,
  type RemoteAgentCreateOrigin,
  type RemoteCaller,
} from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { McpSessionContext } from "../../mcp/McpSessionRegistry.ts";
import { readCallerProviderKind } from "../antigravityOrchestration.ts";
import type { EnvironmentResolver } from "../environment/EnvironmentDirectory.ts";
import type { RemoteEnvironmentClient } from "../environment/remote/RemoteEnvironmentClient.ts";
import type { RemoteTransportError } from "../environment/remote/EnvironmentTransport.ts";
import { readThreadById } from "../threadStore.ts";
import { delegationDepth } from "./agentCrew.ts";
import { AgentServiceError } from "./errors.ts";

export type RemoteAgentCreateRequest = Omit<RemoteAgentCreateArgs, "requestId" | "origin">;

export type RemoteAgentCreateSession = Pick<McpSessionContext, "threadId" | "providerId">;

type RemoteClient = Pick<
  RemoteEnvironmentClient["Service"],
  "getCapabilities" | "orchestrate" | "self"
>;

const invalid = (detail: string) => new AgentServiceError({ reason: "invalid", detail });
const rejected = (detail: string) => new AgentServiceError({ reason: "rejected", detail });

const outdated = (environment: EnvironmentBinding) =>
  rejected(`Update Scuttle on ${environment.name} to create agents on it.`);

const unconfirmed = (environment: EnvironmentBinding) =>
  rejected(
    `Creating the agent on ${environment.name} was not confirmed. Check its agents before trying again.`,
  );

const transportFailure = (environment: EnvironmentBinding, error: RemoteTransportError) => {
  switch (error.reason) {
    case "outdated":
      return outdated(environment);
    case "timeout":
      return unconfirmed(environment);
    case "offline":
      return rejected(`Could not create the agent on ${environment.name}: it is offline.`);
    case "not-linked":
      return rejected(`Could not create the agent on ${environment.name}: it is not linked.`);
    default:
      return rejected(`Could not create the agent on ${environment.name}: ${error.message}`);
  }
};

/** The target's tunnel answers 413 when the reply is too large, after the request has run. */
const AMBIGUOUS_CLIENT_STATUSES: ReadonlySet<number> = new Set([408, 409, 413]);

const createFailure = (environment: EnvironmentBinding, error: RemoteTransportError) => {
  const { status, retried } = error;
  const refused =
    retried !== true &&
    status !== undefined &&
    status >= 400 &&
    status < 500 &&
    !AMBIGUOUS_CLIENT_STATUSES.has(status);
  return refused ? transportFailure(environment, error) : unconfirmed(environment);
};

export const makeRemoteAgentCreator = (deps: {
  readonly db: Database;
  readonly client: RemoteClient;
  readonly resolveEnvironment: EnvironmentResolver;
}) => {
  const { db, client, resolveEnvironment } = deps;

  const resolve = (choice: EnvironmentChoice | undefined) =>
    choice === undefined
      ? Effect.succeed<EnvironmentBinding | null>(null)
      : resolveEnvironment(choice).pipe(Effect.mapError((error) => invalid(error.message)));

  const createOnEnvironment = Effect.fn("RemoteAgentCreate.create")(function* (
    environment: EnvironmentBinding,
    caller: RemoteCaller,
    request: RemoteAgentCreateRequest,
    origin: RemoteAgentCreateOrigin,
    requestId: string,
  ) {
    const capabilities = yield* client
      .getCapabilities(environment.id, { callerProviderKind: caller.providerKind })
      .pipe(Effect.mapError((error) => transportFailure(environment, error)));
    if (!capabilities.features.includes(REMOTE_AGENT_CREATE_FEATURE)) {
      return yield* outdated(environment);
    }

    const response = yield* client
      .orchestrate(
        environment.id,
        {
          caller,
          tool: "scuttle_agent_create",
          args: { ...request, origin, requestId },
        },
        { idempotent: true, requestId },
      )
      .pipe(Effect.mapError((error) => createFailure(environment, error)));
    if (response.kind === "error") {
      return yield* invalid(
        `Could not create the agent on ${environment.name}: ${response.message}`,
      );
    }

    return yield* Schema.decodeUnknownEffect(Agent)(response.result).pipe(
      Effect.mapError(() => unconfirmed(environment)),
    );
  });

  const callerForSession = Effect.fn("RemoteAgentCreate.callerForSession")(function* (
    session: RemoteAgentCreateSession,
  ) {
    const parent = readThreadById(db, session.threadId);
    if (!parent) return yield* rejected("The calling thread no longer exists.");
    const environment = yield* client.self();
    return {
      environment,
      threadId: parent.id,
      title: parent.title,
      runtimeMode: parent.runtimeMode,
      depth: delegationDepth(db, parent.id),
      providerKind: readCallerProviderKind(db, session) ?? parent.modelSelection.providerKind,
    } satisfies RemoteCaller;
  });

  const createForSession = Effect.fn("RemoteAgentCreate.forSession")(function* (
    session: RemoteAgentCreateSession,
    environment: EnvironmentBinding,
    request: RemoteAgentCreateRequest,
  ) {
    const caller = yield* callerForSession(session);
    return yield* createOnEnvironment(environment, caller, request, "agent", crypto.randomUUID());
  });

  const createAsUser = Effect.fn("RemoteAgentCreate.asUser")(function* (
    environment: EnvironmentBinding,
    request: RemoteAgentCreateRequest,
    requestId: string = crypto.randomUUID(),
  ) {
    const caller: RemoteCaller = {
      environment: yield* client.self(),
      threadId: ThreadId.make("agent-create"),
      title: "Create agent",
      runtimeMode: "full-access",
      depth: 0,
      providerKind: request.modelSelection?.providerKind ?? "claude",
    };
    return yield* createOnEnvironment(environment, caller, request, "user", requestId);
  });

  return { resolve, createForSession, createAsUser };
};

export type RemoteAgentCreator = ReturnType<typeof makeRemoteAgentCreator>;
