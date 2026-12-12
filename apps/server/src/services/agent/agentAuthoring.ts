import type { Database } from "bun:sqlite";
import { ModelSelection, ThreadRuntime } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { checkAntigravityOrchestrationPolicy } from "../../providers/antigravityPolicy.ts";
import type { AgentService } from "../AgentService.ts";
import { readCallerProviderKind, targetProviderKind } from "../antigravityOrchestration.ts";
import type { ProviderService } from "../ProviderService.ts";
import { formatThreadLink } from "./agentLinks.ts";
import { MAX_INSTRUCTIONS_CHARS } from "./agentOrchestration.ts";
import { listAgents, readAgentByPrimaryThreadId } from "./agentStore.ts";
import { AgentServiceError, toInvalidError } from "./errors.ts";

const NonBlank = Schema.String.check(Schema.isPattern(/\S/));

export const AgentProfile = Schema.Struct({
  name: NonBlank.check(Schema.isMaxLength(100), Schema.isPattern(/^[^\r\n]+$/)),
  purpose: NonBlank.check(Schema.isMaxLength(400)),
  instructionsMd: NonBlank.check(Schema.isMaxLength(MAX_INSTRUCTIONS_CHARS)),
  runtime: Schema.optionalKey(ThreadRuntime),
  modelSelection: Schema.optionalKey(ModelSelection),
});

interface AuthorSession {
  readonly threadId: string;
  readonly projectId: string;
  readonly agentId?: string | undefined;
  readonly delegationId?: string | undefined;
  readonly providerId?: string | undefined;
}

export const authorAgent = Effect.fn("AgentService.authorAgent")(function* (
  db: Database,
  agents: AgentService["Service"],
  providers: ProviderService["Service"],
  session: AuthorSession,
  profile: typeof AgentProfile.Type,
) {
  const author = readAgentByPrimaryThreadId(db, session.threadId);
  if (
    !author ||
    session.delegationId !== undefined ||
    author.projectId !== session.projectId ||
    (session.agentId !== undefined && author.id !== session.agentId)
  ) {
    return yield* toInvalidError({
      message: "Create agents from a Scuttle agent's primary thread.",
    });
  }

  const name = profile.name.trim();
  const existing = listAgents(db).find(
    (agent) =>
      agent.projectId === author.projectId && agent.name.toLowerCase() === name.toLowerCase(),
  );
  if (existing) {
    return yield* new AgentServiceError({
      reason: "conflict",
      detail: `${formatThreadLink(existing.name, existing.primaryThreadId)} already exists. Choose another name.`,
    });
  }

  const modelSelection = profile.modelSelection ?? author.modelSelection;
  const blocked = checkAntigravityOrchestrationPolicy({
    callerProviderKind: readCallerProviderKind(db, session),
    targetProviderKind: targetProviderKind(db, modelSelection),
    actionLabel: "agent creation",
  });
  if (blocked) return yield* toInvalidError({ message: blocked });

  if (profile.modelSelection) {
    const snapshots = yield* providers.listSnapshots();
    const provider = snapshots.find(
      (p) => p.id === modelSelection.providerId && p.kind === modelSelection.providerKind,
    );
    const model = provider?.models.find((m) => m.slug === modelSelection.model);
    if (
      !provider?.enabled ||
      !model ||
      (modelSelection.effort && !model.efforts.includes(modelSelection.effort))
    ) {
      return yield* toInvalidError({
        message:
          "Choose an enabled provider, model and supported effort from scuttle_capabilities.",
      });
    }
  }

  const agent = yield* agents.create({
    ...profile,
    name,
    projectId: author.projectId,
    environmentId: author.environment?.id ?? null,
    modelSelection,
  });

  return {
    agentId: agent.id,
    name: agent.name,
    purpose: agent.purpose,
    runtime: agent.runtime,
    modelSelection: agent.modelSelection,
    primaryThreadId: agent.primaryThreadId,
    link: formatThreadLink(agent.name, agent.primaryThreadId),
  };
});
