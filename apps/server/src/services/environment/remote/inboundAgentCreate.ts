import type { Database } from "bun:sqlite";
import {
  Agent,
  type CreateAgentInput,
  type OrchestrateInput,
  RemoteAgentCreateArgs,
  type RemoteCaller,
} from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import { omitUndefined } from "@scuttle/shared/object";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { recordClientRequest, readClientRequest } from "../../../mcp/threadOrchestrationStore.ts";
import { SqliteDatabase } from "../../../persistence/Sqlite.ts";
import { checkAntigravityOrchestrationPolicy } from "../../../providers/antigravityPolicy.ts";
import { errorMessage } from "../../../providers/guards.ts";
import { AgentService } from "../../AgentService.ts";
import { targetProviderKind } from "../../antigravityOrchestration.ts";
import { ProjectService } from "../../ProjectService.ts";
import { ProviderService } from "../../ProviderService.ts";
import { resolveProject } from "../../projectResolve.ts";
import { formatThreadLink } from "../../agent/agentLinks.ts";
import { pickDefaultModelSelection } from "../../agent/agentPrompts.ts";
import { listAgents } from "../../agent/agentStore.ts";
import { originOf } from "./inboundParents.ts";

const decodeArgs = Schema.decodeUnknownSync(RemoteAgentCreateArgs, {
  onExcessProperty: "error",
});
const decodeAgent = Schema.decodeUnknownSync(Agent);
const createLock = Semaphore.makeUnsafe(1);

const fail = (message: string) => Effect.fail(new Error(message));

const performCreate = (
  db: Database,
  caller: RemoteCaller,
  args: RemoteAgentCreateArgs,
  onInsert: (agent: Agent) => void,
) =>
  Effect.gen(function* () {
    const resolved = yield* resolveProject(args.project);
    if (resolved.kind === "unresolved") return yield* fail(resolved.message);

    const projects = yield* ProjectService;
    const project = yield* projects
      .get(ProjectId.make(resolved.project.id))
      .pipe(Effect.mapError((error) => new Error(error.message)));

    const providers = yield* ProviderService;
    const snapshots = yield* providers.listSnapshots();
    const selection = args.modelSelection ?? pickDefaultModelSelection(snapshots);
    if (args.modelSelection !== undefined) {
      const provider = snapshots.find(
        (candidate) =>
          candidate.id === selection.providerId && candidate.kind === selection.providerKind,
      );
      const model = provider?.models.find((candidate) => candidate.slug === selection.model);
      if (
        !provider?.enabled ||
        !model ||
        (selection.effort !== undefined && !model.efforts.includes(selection.effort))
      ) {
        return yield* fail(
          "Choose an enabled provider, model and supported effort from scuttle_capabilities.",
        );
      }
    }
    if (args.origin === "agent") {
      const blocked = checkAntigravityOrchestrationPolicy({
        callerProviderKind: caller.providerKind,
        targetProviderKind: targetProviderKind(db, selection),
        actionLabel: "agent creation",
      });
      if (blocked !== null) return yield* fail(blocked);
    }

    const name = args.name.trim();
    if (args.origin === "agent") {
      const existing = listAgents(db).find(
        (agent) =>
          agent.projectId === project.id && agent.name.toLowerCase() === name.toLowerCase(),
      );
      if (existing) {
        return yield* fail(
          `${formatThreadLink(existing.name, existing.primaryThreadId)} already exists. Choose another name.`,
        );
      }
    }

    const input: CreateAgentInput = {
      kind: "lead",
      name,
      projectId: project.id,
      environmentId: null,
      ...omitUndefined({
        avatar: args.avatar,
        purpose: args.purpose,
        runtime: args.runtime,
        modelSelection: selection,
        modelStack: args.modelStack,
        instructionsMd: args.instructionsMd,
        useGlobalContext: args.useGlobalContext,
        checkInIntervalMinutes: args.checkInIntervalMinutes,
        startOnboarding: args.startOnboarding,
      }),
    };
    const agents = yield* AgentService;
    return yield* agents
      .create(input, { runtimeMode: caller.runtimeMode, onInsert })
      .pipe(Effect.mapError((error) => new Error(error.message)));
  });

const readCached = (value: unknown) =>
  Effect.try({
    try: () => decodeAgent(value),
    catch: (error) => new Error(errorMessage(error)),
  });

export const createInboundAgent = Effect.fn("InboundAgentCreate.create")(function* (
  input: OrchestrateInput,
) {
  if (input.args.environmentId !== undefined) {
    return yield* fail("A remote tool cannot forward to another environment.");
  }
  const args = yield* Effect.try({
    try: () => decodeArgs(input.args),
    catch: (error) => new Error(errorMessage(error)),
  });
  const { db } = yield* SqliteDatabase;
  const callerKey = `${originOf(input.caller)}:${input.caller.threadId}`;
  const cached = readClientRequest(db, "scuttle_agent_create", callerKey, args.requestId);
  if (cached !== undefined) return yield* readCached(cached);

  return yield* createLock.withPermit(
    Effect.gen(function* () {
      const again = readClientRequest(db, "scuttle_agent_create", callerKey, args.requestId);
      if (again !== undefined) return yield* readCached(again);
      return yield* performCreate(db, input.caller, args, (agent) =>
        recordClientRequest(db, "scuttle_agent_create", callerKey, args.requestId, agent),
      );
    }),
  );
});
