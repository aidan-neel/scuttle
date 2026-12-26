import type { Agent, CreateAgentInput, SetupAgentStartInput } from "@scuttle/contracts";
import type { AgentId } from "@scuttle/shared/ids";
import { omitUndefined } from "@scuttle/shared/object";
import * as Effect from "effect/Effect";
import type { EnvironmentResolver } from "../environment/EnvironmentDirectory.ts";
import { localPlacementProblem } from "../environment/localPlacement.ts";
import type * as ProjectService from "../ProjectService.ts";
import type { makeAgentCreator } from "./agentCreate.ts";
import { AgentServiceError, toInvalidError, toNotFoundError } from "./errors.ts";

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
}) => {
  const { projects, resolveEnvironment, createAgentForProject, startSetup } = deps;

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

  const createLead = Effect.fn("AgentService.createLead")(function* (input: CreateAgentInput) {
    if (!input.projectId && !input.path) {
      return yield* new AgentServiceError({
        reason: "invalid",
        detail: "Either projectId or path is required.",
      });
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
      ...omitUndefined({ runtime: input.runtime, environment }),
    });
  });

  return Effect.fn("AgentService.create")(function* (input: CreateAgentInput) {
    const created: Agent =
      input.kind === "orchestrator" ? yield* createOrchestrator(input) : yield* createLead(input);
    if (input.startOnboarding === true) yield* startSetup(created.id).pipe(Effect.ignore);

    return created;
  });
};
