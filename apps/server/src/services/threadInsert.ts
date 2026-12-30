import type { Database } from "bun:sqlite";
import type { CreateThreadInput, EnvironmentBinding, ThreadStatus } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import type * as EventBus from "./EventBus.ts";
import type * as ProjectService from "./ProjectService.ts";
import { createThreadWithLocation } from "./threadRuntime.ts";
import type * as WorktreeService from "./WorktreeService.ts";

export const insertThreadWithProject = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly worktrees: WorktreeService.WorktreeService["Service"];
  readonly projects: ProjectService.ProjectService["Service"];
  readonly input: {
    readonly projectId: CreateThreadInput["projectId"];
    readonly title: string;
    readonly runtime: CreateThreadInput["runtime"];
    readonly branch: string;
    readonly modelSelection: CreateThreadInput["modelSelection"];
    readonly runtimeMode?: CreateThreadInput["runtimeMode"];
    readonly interactionMode?: CreateThreadInput["interactionMode"];
    readonly plannedWorktree?: import("./worktree/worktreeInputs.ts").PlannedLocation | undefined;
    readonly setupWorktree?: boolean;
    readonly requireBase?: boolean | undefined;
    readonly headBranch?: string | undefined;
    readonly worktreePath?: string | undefined;
    readonly startFromOrigin?: boolean | undefined;
    readonly compactAtTokens?: number | undefined;
    readonly environment?: EnvironmentBinding | null | undefined;
    readonly spawned?: boolean | undefined;
    readonly initialStatus: ThreadStatus;
  };
}) =>
  deps.projects.get(deps.input.projectId).pipe(
    Effect.mapError((err) => err.message),
    Effect.flatMap((project) =>
      createThreadWithLocation({
        db: deps.db,
        eventBus: deps.eventBus,
        worktrees: deps.worktrees,
        project,
        ...deps.input,
        environment:
          deps.input.environment === undefined
            ? (project.environment ?? null)
            : deps.input.environment,
      }),
    ),
  );
