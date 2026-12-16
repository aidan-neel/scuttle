import type { Database } from "bun:sqlite";
import { EnvironmentChoice, ModelSelection, type Project, ThreadRuntime } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { checkAntigravityOrchestrationPolicy } from "../../providers/antigravityPolicy.ts";
import type { AgentService } from "../AgentService.ts";
import { readCallerProviderKind, targetProviderKind } from "../antigravityOrchestration.ts";
import type * as ProjectService from "../ProjectService.ts";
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
  useGlobalContext: Schema.optionalKey(Schema.Boolean),
  runtime: Schema.optionalKey(ThreadRuntime),
  modelSelection: Schema.optionalKey(ModelSelection),
  projectId: Schema.optionalKey(ProjectId),
  scratch: Schema.optionalKey(Schema.Boolean),
  environmentId: Schema.optionalKey(EnvironmentChoice),
});

interface AuthorSession {
  readonly threadId: string;
  readonly projectId: string;
  readonly agentId?: string | undefined;
  readonly delegationId?: string | undefined;
  readonly providerId?: string | undefined;
}

type AuthorProjects = Pick<
  ProjectService.ProjectService["Service"],
  "get" | "ensureScratch" | "list"
>;

const formatAvailableProjects = (
  projects: ReadonlyArray<{ readonly id: string; readonly name: string }>,
) =>
  projects.length === 0
    ? "none"
    : projects.map((project) => `${project.name} (${project.id})`).join(", ");

export const authorAgent = Effect.fn("AgentService.authorAgent")(function* (
  db: Database,
  agents: AgentService["Service"],
  providers: ProviderService["Service"],
  projects: AuthorProjects,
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

  if (profile.projectId !== undefined && profile.scratch === true) {
    return yield* toInvalidError({
      message: "Pass either `projectId` or `scratch: true`, not both.",
    });
  }

  let targetProject: Project;
  if (profile.scratch === true) {
    const scratchInput =
      profile.environmentId === undefined ? {} : { environmentId: profile.environmentId };
    targetProject = yield* projects
      .ensureScratch(scratchInput)
      .pipe(Effect.mapError(toInvalidError));
  } else if (profile.projectId !== undefined) {
    const found = yield* projects.get(profile.projectId).pipe(Effect.option);
    if (found._tag === "None") {
      const available = yield* projects.list();
      return yield* toInvalidError({
        message: `Project "${profile.projectId}" was not found. Available projects: ${formatAvailableProjects(available)}. Call scuttle_project_list to inspect them.`,
      });
    }
    targetProject = found.value;
  } else {
    targetProject = yield* projects
      .get(ProjectId.make(author.projectId))
      .pipe(Effect.mapError(toInvalidError));
  }

  const name = profile.name.trim();
  const existing = listAgents(db).find(
    (agent) =>
      agent.projectId === targetProject.id && agent.name.toLowerCase() === name.toLowerCase(),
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

  const environmentId =
    profile.environmentId !== undefined
      ? profile.environmentId
      : (targetProject.environment?.id ?? null);
  const agent = yield* agents.create({
    name,
    purpose: profile.purpose,
    instructionsMd: profile.instructionsMd,
    ...(profile.useGlobalContext === undefined
      ? {}
      : { useGlobalContext: profile.useGlobalContext }),
    ...(profile.runtime === undefined ? {} : { runtime: profile.runtime }),
    modelSelection,
    projectId: targetProject.id,
    environmentId,
  });

  return {
    agentId: agent.id,
    name: agent.name,
    purpose: agent.purpose,
    runtime: agent.runtime,
    modelSelection: agent.modelSelection,
    ...(agent.useGlobalContext === true ? { useGlobalContext: true } : {}),
    primaryThreadId: agent.primaryThreadId,
    projectId: agent.projectId,
    projectName: agent.projectName,
    ...(agent.environment === undefined ? {} : { environment: agent.environment }),
    link: formatThreadLink(agent.name, agent.primaryThreadId),
  };
});
