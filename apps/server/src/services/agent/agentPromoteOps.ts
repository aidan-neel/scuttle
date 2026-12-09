import type { Database } from "bun:sqlite";
import {
  type Agent,
  type AgentMemory,
  type ModelSelection,
  type ProviderConfig,
  type PromoteThreadSeedSource,
  type PromoteThreadToAgentInput,
  type PromoteThreadToAgentResult,
  THREAD_TITLE_MAX_LENGTH,
  type Thread,
} from "@scuttle/contracts";
import { formatAgentName } from "@scuttle/shared/agentName";
import { deriveBotAvatar } from "@scuttle/shared/botAvatar";
import { AgentId, AgentMemoryId, type ProviderId, type ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { checkAntigravityOrchestrationPolicy } from "../../providers/antigravityPolicy.ts";
import { runOneShotTurn } from "../../providers/oneShotTurn.ts";
import { getHarnessAdapter } from "../../providers/registry.ts";
import type { HarnessAdapter } from "../../providers/types.ts";
import { controllerProviderKind, targetProviderKind } from "../antigravityOrchestration.ts";
import type * as EventBus from "../EventBus.ts";
import type * as ProjectService from "../ProjectService.ts";
import type * as ProviderService from "../ProviderService.ts";
import { readThreadById, readTurnsForThread, renameThreadRow } from "../threadStore.ts";
import { insertAgent, insertMemory, readAgentById } from "./agentStore.ts";
import { defaultInstructionsMd } from "./agentPrompts.ts";
import {
  buildPromotionPrompt,
  fallbackPromotionSeed,
  hasPromotableHistory,
  MAX_SEED_MEMORIES,
  parsePromotionSeed,
  promotionBlock,
  type PromotionSeed,
  truncateClean,
} from "./agentPromote.ts";
import { writeScratchpad } from "./agentScratchpadStore.ts";
import { AgentServiceError, notFound } from "./errors.ts";
import { resolveSummarizerModel } from "./handoffSummarizer.ts";

export const PROMOTION_TIMEOUT_MS = 45_000;

export type PromotionModel = (input: {
  readonly thread: Thread;
  readonly agentId: AgentId;
  readonly prompt: string;
}) => Promise<string | undefined>;

export const makePromotionModel = (deps: {
  readonly db: Database;
  readonly providers: ProviderService.ProviderService["Service"];
  readonly dataDir: string | undefined;
  readonly adapterFor?: (kind: ProviderConfig["kind"]) => HarnessAdapter;
}): PromotionModel => {
  const { db, providers } = deps;
  const adapterFor = deps.adapterFor ?? getHarnessAdapter;

  const enabledProvider = (id: ProviderId) =>
    Effect.runPromise(providers.getConfig(id).pipe(Effect.option)).then((found) =>
      Option.isSome(found) && found.value.enabled ? found.value : undefined,
    );

  const usable = async (thread: Thread, selection: ModelSelection) => {
    const blocked = checkAntigravityOrchestrationPolicy({
      callerProviderKind: controllerProviderKind(db, thread.modelSelection),
      targetProviderKind: targetProviderKind(db, selection),
      actionLabel: "summarizing a thread",
    });
    return blocked === null ? enabledProvider(selection.providerId) : undefined;
  };

  return async ({ thread, agentId, prompt }) => {
    const selection = resolveSummarizerModel(db, {
      id: agentId,
      projectId: thread.projectId,
      modelStack: {},
    });
    const config = selection ? await usable(thread, selection) : undefined;
    if (!selection || !config) return undefined;
    const outcome = await runOneShotTurn({
      adapter: adapterFor(config.kind),
      turn: {
        config,
        cwd: thread.cwd,
        prompt,
        model: selection.model,
        ...(selection.effort ? { effort: selection.effort } : {}),
        runtimeMode: "approval-required",
        interactionMode: "default",
        dataDir: deps.dataDir,
      },
      timeoutMs: PROMOTION_TIMEOUT_MS,
    });
    return outcome.kind === "replied" ? outcome.text : undefined;
  };
};

interface ResolvedSeed {
  readonly seed: PromotionSeed | null;
  readonly source: PromoteThreadSeedSource;
}

const insertPromotedRows = (
  db: Database,
  input: {
    readonly agent: Agent;
    readonly memories: ReadonlyArray<AgentMemory>;
    readonly scratchpad: string;
  },
): void => {
  db.transaction(() => {
    insertAgent(db, input.agent);
    db.prepare("UPDATE agent_delegations SET agent_id = ? WHERE parent_thread_id = ?").run(
      input.agent.id,
      input.agent.primaryThreadId,
    );
    db.prepare("UPDATE agent_delegation_questions SET agent_id = ? WHERE parent_thread_id = ?").run(
      input.agent.id,
      input.agent.primaryThreadId,
    );
    for (const memory of input.memories) insertMemory(db, memory);
    if (input.scratchpad.length > 0) {
      writeScratchpad(
        db,
        input.agent.id,
        { content: input.scratchpad, mode: "replace" },
        input.agent.createdAt,
      );
    }
  })();
};

export const makeAgentPromoteOps = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly projects: ProjectService.ProjectService["Service"];
  readonly promotionModel: PromotionModel;
}) => {
  const { db, eventBus, projects, promotionModel } = deps;

  const resolveSeed = async (
    thread: Thread,
    agentId: AgentId,
    input: PromoteThreadToAgentInput,
  ): Promise<ResolvedSeed> => {
    const turns = readTurnsForThread(db, thread);
    if (input.seedFromHistory === false || !hasPromotableHistory(thread, turns)) {
      return { seed: null, source: "none" };
    }
    const reply = await promotionModel({
      thread,
      agentId,
      prompt: buildPromotionPrompt({ thread, turns }),
    }).catch(() => undefined);
    const parsed = reply === undefined ? undefined : parsePromotionSeed(reply);
    return parsed
      ? { seed: parsed, source: "model" }
      : { seed: fallbackPromotionSeed(thread, turns), source: "fallback" };
  };

  const promote = Effect.fn("AgentService.promoteThread")(function* (
    threadId: ThreadId,
    input: PromoteThreadToAgentInput,
  ) {
    const initial = readThreadById(db, threadId);
    if (!initial) return yield* notFound("Thread", threadId);
    const initialBlock = promotionBlock(db, initial);
    if (initialBlock) return yield* initialBlock;
    const project = yield* projects
      .get(initial.projectId)
      .pipe(Effect.mapError((err) => notFound("Project", err.message)));
    if (project.isScratch) {
      return yield* new AgentServiceError({
        reason: "invalid",
        detail:
          "A scratch thread has no project, so it cannot become a Bot. Move it into a project first.",
      });
    }

    const id = AgentId.make(crypto.randomUUID());
    const { seed, source } = yield* Effect.promise(() => resolveSeed(initial, id, input));

    const thread = readThreadById(db, threadId);
    if (!thread) return yield* notFound("Thread", threadId);
    const block = promotionBlock(db, thread);
    if (block) return yield* block;

    const explicitName = input.name?.trim();
    const name =
      explicitName || seed?.name || thread.title.trim() || formatAgentName(project.name, "Agent");
    const purpose = input.purpose?.trim() || seed?.purpose || "";
    const now = new Date().toISOString();
    const base = defaultInstructionsMd(name, project.name, project.path);
    const append = seed?.instructionsAppend ?? "";
    const draft: Agent = {
      id,
      projectId: thread.projectId,
      projectName: project.name,
      projectPath: project.path,
      name,
      avatar: deriveBotAvatar(id),
      purpose,
      primaryThreadId: thread.id,
      runtime: thread.runtime,
      modelSelection: thread.modelSelection,
      modelStack: { agent: thread.modelSelection },
      instructionsMd: append.length > 0 ? `${base}\n\n## From This Thread\n${append}\n` : base,
      pinned: false,
      needsAttention: false,
      ...(thread.environment ? { environment: thread.environment } : {}),
      createdAt: now,
      updatedAt: now,
    };
    const memories = (seed?.memories ?? [])
      .slice(0, MAX_SEED_MEMORIES)
      .map((memory): AgentMemory => ({
        id: AgentMemoryId.make(crypto.randomUUID()),
        agentId: id,
        category: memory.category,
        title: memory.title,
        content: memory.content,
        pinned: memory.pinned,
        source: "agent",
        hitCount: 0,
        createdAt: now,
        updatedAt: now,
      }));

    insertPromotedRows(db, { agent: draft, memories, scratchpad: seed?.scratchpad ?? "" });
    const agent = readAgentById(db, id) ?? draft;
    const renamed =
      explicitName !== undefined && explicitName.length > 0
        ? renameThreadRow(db, thread.id, truncateClean(explicitName, THREAD_TITLE_MAX_LENGTH))
        : null;
    if (renamed) eventBus.publishSync({ kind: "thread.upserted", thread: renamed });
    eventBus.publishSync({ kind: "agent.upserted", agent });
    for (const memory of memories) eventBus.publishSync({ kind: "agent.memory.upserted", memory });

    return {
      agent,
      seededMemories: memories,
      seedSource: source,
    } satisfies PromoteThreadToAgentResult;
  });

  return { promote };
};
