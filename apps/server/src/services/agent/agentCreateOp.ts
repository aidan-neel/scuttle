import {
  type Agent,
  type CreateAgentInput,
  type EnvironmentBinding,
  type ProjectTarget,
  type SetupAgentStartInput,
  WorkspacePath,
} from "@scuttle/contracts";
import type { AgentId } from "@scuttle/shared/ids";
import { omitUndefined } from "@scuttle/shared/object";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { EnvironmentResolver } from "../environment/EnvironmentDirectory.ts";
import { localPlacementProblem } from "../environment/localPlacement.ts";
import type * as ProjectService from "../ProjectService.ts";
import type { makeAgentCreator } from "./agentCreate.ts";
import type { RemoteAgentCreator } from "./agentRemoteCreate.ts";
import type { CreateAgentOptions } from "./agentServiceTypes.ts";
import { AgentServiceError, toInvalidError, toNotFoundError } from "./errors.ts";

const decodeWorkspacePath = Schema.decodeUnknownEffect(WorkspacePath);

const profileOf = (input: CreateAgentInput) => ({
  name: input.name.trim(),
  ...omitUndefined({
    avatar: input.avatar,
    purpose: input.purpose,
    modelSelection: input.modelSelection,
    modelStack: input.modelStack,
    instructionsMd: input.instructionsMd,
    useGlobalContext: input.useGlobalContext,
    checkInIntervalMinutes: input.checkInIntervalMinutes,
  }),
});

const isPlaced = (input: CreateAgentInput): boolean =>
  input.projectId !== undefined ||
  input.path !== undefined ||
  input.runtime === "worktree" ||
  (input.environmentId !== undefined && input.environmentId !== null);

export const makeAgentCreateOp = (deps: {
  readonly projects: Pick<
    ProjectService.ProjectService["Service"],
    "get" | "create" | "ensureScratch"
  >;
  readonly resolveEnvironment: EnvironmentResolver;
  readonly createAgentForProject: ReturnType<typeof makeAgentCreator>;
  readonly startSetup: (
    agentId: AgentId,
    input?: SetupAgentStartInput,
  ) => Effect.Effect<unknown, AgentServiceError>;
  readonly remoteAgents: RemoteAgentCreator | null;
}) => {
  const { projects, resolveEnvironment, createAgentForProject, startSetup, remoteAgents } = deps;

  const createOrchestrator = Effect.fn("AgentService.createOrchestrator")(function* (
    input: CreateAgentInput,
  ) {
    if (isPlaced(input)) {
      return yield* toInvalidError({
        message:
          "An orchestrator works across all projects from this machine. Leave out projectId, path, runtime and environmentId.",
      });
    }
    const project = yield* projects.ensureScratch({}).pipe(Effect.mapError(toInvalidError));

    return yield* createAgentForProject({ ...profileOf(input), project, kind: "orchestrator" });
  });

  const resolveLeadEnvironment = Effect.fn("AgentService.resolveLeadEnvironment")(function* (
    input: CreateAgentInput,
  ) {
    if (input.environmentId !== undefined) {
      return yield* resolveEnvironment(input.environmentId).pipe(Effect.mapError(toInvalidError));
    }
    if (input.projectId === undefined) return null;
    const found = yield* projects.get(input.projectId).pipe(Effect.option);
    return found._tag === "Some" ? (found.value.environment ?? null) : null;
  });

  const remoteProjectTarget = Effect.fn("AgentService.remoteProjectTarget")(function* (
    input: CreateAgentInput,
    environment: EnvironmentBinding,
  ): Effect.fn.Return<ProjectTarget, AgentServiceError> {
    if (input.projectId !== undefined) {
      const found = yield* projects.get(input.projectId).pipe(Effect.option);
      if (found._tag === "Some") {
        return found.value.isScratch
          ? { kind: "scratch" }
          : { kind: "cwd", cwd: found.value.path, create: true };
      }
      return { kind: "id", projectId: input.projectId };
    }
    const cwd = yield* decodeWorkspacePath(input.path ?? "").pipe(
      Effect.mapError(() =>
        toInvalidError({
          message: `Enter an absolute folder path on ${environment.name}, such as /home/you/repo.`,
        }),
      ),
    );
    return { kind: "cwd", cwd, create: true };
  });

  const createLead = Effect.fn("AgentService.createLead")(function* (
    input: CreateAgentInput,
    options?: CreateAgentOptions,
  ) {
    if (!input.projectId && !input.path) {
      return yield* new AgentServiceError({
        reason: "invalid",
        detail: "Either projectId or path is required.",
      });
    }
    const targetEnvironment = yield* resolveLeadEnvironment(input);
    if (targetEnvironment !== null) {
      if (remoteAgents === null) {
        return yield* new AgentServiceError({
          reason: "rejected",
          detail: "Linked environments are not available on this server.",
        });
      }
      const project = yield* remoteProjectTarget(input, targetEnvironment);
      const request = {
        name: input.name.trim(),
        project,
        ...omitUndefined({
          avatar: input.avatar,
          purpose: input.purpose,
          runtime: input.runtime,
          modelSelection: input.modelSelection,
          modelStack: input.modelStack,
          instructionsMd: input.instructionsMd,
          useGlobalContext: input.useGlobalContext,
          checkInIntervalMinutes: input.checkInIntervalMinutes,
          startOnboarding: input.startOnboarding,
        }),
      };
      const agent = yield* remoteAgents.createAsUser(targetEnvironment, request, input.requestId);
      return { ...agent, environment: targetEnvironment };
    }

    const environment =
      input.environmentId === undefined
        ? undefined
        : yield* resolveEnvironment(input.environmentId).pipe(Effect.mapError(toInvalidError));
    const project = input.projectId
      ? yield* projects.get(input.projectId).pipe(Effect.mapError(toNotFoundError))
      : yield* projects
          .create({ path: input.path!, ...omitUndefined({ environmentId: input.environmentId }) })
          .pipe(Effect.mapError(toInvalidError));
    const misplaced = localPlacementProblem(project, environment);
    if (misplaced !== null) return yield* toInvalidError({ message: misplaced });

    return yield* createAgentForProject({
      ...profileOf(input),
      project,
      kind: "lead",
      ...omitUndefined({
        runtime: input.runtime,
        environment,
        runtimeMode: options?.runtimeMode,
        onInsert: options?.onInsert,
      }),
    });
  });

  return Effect.fn("AgentService.create")(function* (
    input: CreateAgentInput,
    options?: CreateAgentOptions,
  ) {
    const created: Agent =
      input.kind === "orchestrator"
        ? yield* createOrchestrator(input)
        : yield* createLead(input, options);
    if (input.startOnboarding === true && created.environment === undefined) {
      yield* startSetup(created.id).pipe(Effect.ignore);
    }

    return created;
  });
};
