import type { Database } from "bun:sqlite";
import type {
  Agent,
  EnvironmentBinding,
  ModelSelection,
  Project,
  RuntimeMode,
} from "@scuttle/contracts";
import { deriveBotAvatar } from "@scuttle/shared/botAvatar";
import { AgentId } from "@scuttle/shared/ids";
import { omitUndefined } from "@scuttle/shared/object";
import * as Effect from "effect/Effect";
import type * as EventBus from "../EventBus.ts";
import type * as GitService from "../GitService.ts";
import type * as ProviderService from "../ProviderService.ts";
import type * as ThreadService from "../ThreadService.ts";
import {
  defaultInstructionsMd,
  orchestratorInstructionsMd,
  pickDefaultModelSelection,
} from "./agentPrompts.ts";
import { syncAgentCaptain } from "./agentCaptainSync.ts";
import { supportedRuntime } from "./agentRuntime.ts";
import { insertAgent } from "./agentStore.ts";
import { toRejectedError } from "./errors.ts";

export interface CreateAgentForProjectInput {
  readonly project: Project;
  readonly kind?: Agent["kind"];
  readonly name: string;
  readonly avatar?: Agent["avatar"];
  readonly purpose?: string;
  readonly runtime?: Agent["runtime"];
  readonly modelSelection?: ModelSelection;
  readonly modelStack?: Agent["modelStack"];
  readonly instructionsMd?: string;
  readonly useGlobalContext?: boolean;
  readonly checkInIntervalMinutes?: number;
  readonly environment?: EnvironmentBinding | null;
  readonly runtimeMode?: RuntimeMode;
  readonly onInsert?: (agent: Agent) => void;
}

export const makeAgentCreator = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly providers: ProviderService.ProviderService["Service"];
  readonly threads: ThreadService.ThreadService["Service"];
  readonly git: GitService.GitService["Service"];
}) => {
  const { db, eventBus, providers, threads, git } = deps;

  return Effect.fn("AgentService.createAgentForProject")(function* (
    input: CreateAgentForProjectInput,
  ) {
    const kind = input.kind ?? "lead";
    const snapshots = yield* providers.listSnapshots();
    const modelSelection = input.modelSelection ?? pickDefaultModelSelection(snapshots);
    const environment =
      input.environment === undefined ? (input.project.environment ?? null) : input.environment;
    const requested = input.runtime ?? "local";
    const runtime =
      environment === null ? yield* supportedRuntime(git, input.project.path, requested) : "local";
    const checkoutBranch =
      runtime === "local" && environment === null
        ? yield* git.currentBranch(input.project.path)
        : null;
    const primaryThread = yield* threads
      .createIdle({
        projectId: input.project.id,
        title: input.name,
        runtime,
        branch: checkoutBranch ?? input.project.defaultBranch,
        modelSelection,
        runtimeMode: input.runtimeMode,
        setupWorktree: runtime === "worktree",
        environment,
      })
      .pipe(Effect.mapError(toRejectedError));

    const now = new Date().toISOString();
    const id = AgentId.make(crypto.randomUUID());
    const agent: Agent = {
      id,
      kind,
      projectId: input.project.id,
      projectName: input.project.name,
      projectPath: input.project.path,
      name: input.name,
      avatar: input.avatar ?? deriveBotAvatar(id),
      purpose: input.purpose?.trim() ?? "",
      primaryThreadId: primaryThread.id,
      runtime,
      modelSelection,
      modelStack: input.modelStack ?? { agent: modelSelection },
      instructionsMd:
        input.instructionsMd !== undefined
          ? input.instructionsMd
          : kind === "orchestrator"
            ? orchestratorInstructionsMd(input.name)
            : defaultInstructionsMd(input.name, input.project.name, input.project.path),
      useGlobalContext: input.useGlobalContext ?? true,
      ...omitUndefined({
        checkInIntervalMinutes: input.checkInIntervalMinutes,
        environment: environment ?? undefined,
      }),
      pinned: false,
      needsAttention: false,
      createdAt: now,
      updatedAt: now,
    };
    db.transaction(() => {
      insertAgent(db, agent);
      syncAgentCaptain(db, agent);
      input.onInsert?.(agent);
    })();
    eventBus.publishSync({ kind: "agent.upserted", agent });
    eventBus.publishSync({ kind: "thread.captain.changed", threadId: agent.primaryThreadId });
    return agent;
  });
};
