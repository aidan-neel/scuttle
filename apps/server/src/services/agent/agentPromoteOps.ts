import type { Database } from "bun:sqlite";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type ModelSelection,
  type ProviderConfig,
  type ProviderKind,
  type PromoteThreadSeedSource,
  type PromoteThreadToAgentInput,
  type PromoteThreadToAgentResult,
  type Thread,
} from "@scuttle/contracts";
import { AgentId, type ProviderId, type ThreadId } from "@scuttle/shared/ids";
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
import { readThreadById, readTurnsForThread } from "../threadStore.ts";
import { commitPromotion } from "./agentPromoteCommit.ts";
import {
  buildPromotionPrompt,
  fallbackPromotionSeed,
  hasPromotableHistory,
  parsePromotionSeed,
  promotionBlock,
  promotionRevision,
  type PromotionSeed,
} from "./agentPromote.ts";
import { readAgentByPrimaryThreadId } from "./agentStore.ts";
import { AgentServiceError, notFound } from "./errors.ts";
import { resolveSummarizerModel } from "./handoffSummarizer.ts";

export const PROMOTION_TIMEOUT_MS = 45_000;
export const PROMOTION_MAX_OUTPUT_BYTES = 32 * 1024;

/** Who is asking for the promotion; `undefined` kind means an unidentified agent session. */
export interface PromotionCaller {
  readonly providerKind: ProviderKind | undefined;
}

export type PromotionModel = (input: {
  readonly thread: Thread;
  readonly agentId: AgentId;
  readonly prompt: string;
  readonly caller?: PromotionCaller;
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

  const usable = async (
    thread: Thread,
    selection: ModelSelection,
    caller: PromotionCaller | undefined,
  ) => {
    const blocked = checkAntigravityOrchestrationPolicy({
      callerProviderKind: caller
        ? caller.providerKind
        : controllerProviderKind(db, thread.modelSelection),
      targetProviderKind: targetProviderKind(db, selection),
      actionLabel: "summarizing a thread",
    });
    return blocked === null ? enabledProvider(selection.providerId) : undefined;
  };

  return async ({ thread, agentId, prompt, caller }) => {
    const selection = resolveSummarizerModel(db, {
      id: agentId,
      projectId: thread.projectId,
      modelStack: {},
    });
    const config = selection ? await usable(thread, selection, caller) : undefined;
    if (!selection || !config) return undefined;
    const sandbox = await mkdtemp(join(tmpdir(), "scuttle-promote-"));
    try {
      const outcome = await runOneShotTurn({
        adapter: adapterFor(config.kind),
        turn: {
          config,
          cwd: sandbox,
          prompt,
          model: selection.model,
          ...(selection.effort ? { effort: selection.effort } : {}),
          runtimeMode: "approval-required",
          interactionMode: "default",
          dataDir: deps.dataDir,
        },
        timeoutMs: PROMOTION_TIMEOUT_MS,
        maxOutputBytes: PROMOTION_MAX_OUTPUT_BYTES,
      });
      return outcome.kind === "replied" ? outcome.text : undefined;
    } finally {
      await rm(sandbox, { recursive: true, force: true });
    }
  };
};

interface ResolvedSeed {
  readonly seed: PromotionSeed | null;
  readonly source: PromoteThreadSeedSource;
}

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
    caller: PromotionCaller | undefined,
  ): Promise<ResolvedSeed> => {
    const turns = readTurnsForThread(db, thread);
    if (input.seedFromHistory === false || !hasPromotableHistory(thread, turns)) {
      return { seed: null, source: "none" };
    }
    const fallback = { seed: fallbackPromotionSeed(thread, turns), source: "fallback" } as const;
    if (thread.environment !== undefined) return fallback;
    const reply = await promotionModel({
      thread,
      agentId,
      prompt: buildPromotionPrompt({ thread, turns }),
      ...(caller ? { caller } : {}),
    }).catch(() => undefined);
    const parsed = reply === undefined ? undefined : parsePromotionSeed(reply);
    return parsed ? { seed: parsed, source: "model" } : fallback;
  };

  const promote = Effect.fn("AgentService.promoteThread")(function* (
    threadId: ThreadId,
    input: PromoteThreadToAgentInput,
    caller?: PromotionCaller,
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
          "A scratch thread has no project, so it cannot become an agent. Move it into a project first.",
      });
    }

    const existing = readAgentByPrimaryThreadId(db, threadId);
    const agentId = existing?.id ?? AgentId.make(crypto.randomUUID());
    const revision = promotionRevision(db, initial, existing?.id);
    const { seed, source }: ResolvedSeed = existing
      ? { seed: null, source: "none" }
      : yield* Effect.promise(() => resolveSeed(initial, agentId, input, caller));

    const outcome = commitPromotion(db, { threadId, agentId, project, input, seed, revision });
    if (outcome._tag === "rejected") return yield* outcome.error;

    const { agent, memories, renamed } = outcome;
    if (renamed) eventBus.publishSync({ kind: "thread.upserted", thread: renamed });
    eventBus.publishSync({ kind: "agent.upserted", agent });
    eventBus.publishSync({ kind: "thread.captain.changed", threadId });
    if (outcome.previousCaptain)
      eventBus.publishSync({ kind: "thread.captain.changed", threadId: outcome.previousCaptain });
    for (const memory of memories) eventBus.publishSync({ kind: "agent.memory.upserted", memory });

    return {
      agent,
      seededMemories: memories,
      seedSource: source,
    } satisfies PromoteThreadToAgentResult;
  });

  return { promote };
};
