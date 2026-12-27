import type { Database } from "bun:sqlite";
import {
  type AgentDelegation,
  type ModelFallback,
  type ModelSelection,
  type ProviderSnapshot,
  resolveEffectiveModelTiers,
  slotValue,
  type ThreadTurn,
} from "@scuttle/contracts";
import { omitUndefined } from "@scuttle/shared/object";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import type * as Scope from "effect/Scope";
import type * as EventBus from "../EventBus.ts";
import { readScopedModelTierConfigs } from "../ModelTierService.ts";
import type * as ProviderService from "../ProviderService.ts";
import { logRuntimeEvent } from "../runtimeLog.ts";
import type * as ThreadService from "../ThreadService.ts";
import { readThreadById, readTurnsForThread } from "../threadStore.ts";
import { fallbackSizes } from "../usage/limits/quotaFallback.ts";
import { hasRunningTurnOnThread } from "./agentBounceHelpers.ts";
import { isUsableProvider, makeDelegationPolicy } from "./agentDelegationPolicy.ts";
import { readAgentById } from "./agentStore.ts";
import type { SettleWorker } from "./agentWorkerSettle.ts";
import { readDelegationByDelegationId } from "./agentWorkStore.ts";
import {
  describeExhaustedModels,
  isRuledOut,
  ruleOut,
  saveModelFallback,
  saveWorkerModel,
} from "./modelFallbackStore.ts";

// The failed turn still holds its thread for a moment while a waiting machine move is checked.
const START_RETRY = { times: 20, schedule: Schedule.spaced("50 millis") } as const;

const NO_FALLBACK_NOTE =
  "It did no work, and only a worker on a medium, high, or ultra seat can fall back. Delegate it again with a providerId and model that has quota.";

/** Moves a worker whose provider ran out of quota to another model stack seat, or settles it. */
export const makeWorkerQuotaFallback = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly providers: Pick<ProviderService.ProviderService["Service"], "listSnapshots">;
  readonly threads: Pick<
    ThreadService.ThreadService["Service"],
    "clear" | "sendTurn" | "interrupt"
  >;
  readonly scope: Scope.Scope;
  readonly settleWorker: SettleWorker;
}) => {
  const { db, eventBus, providers, threads, scope, settleWorker } = deps;

  const turnsOf = (delegation: AgentDelegation): ReadonlyArray<ThreadTurn> => {
    const thread = readThreadById(db, delegation.childThreadId);
    return thread ? readTurnsForThread(db, thread) : [];
  };

  /** True while every turn failed on the worker's first prompt without a single tool call. */
  const didNoWork = (delegation: AgentDelegation, failed: ThreadTurn): boolean =>
    turnsOf(delegation).every(
      (turn) =>
        turn.status === "failed" &&
        turn.activities.length === 0 &&
        turn.approvals.length === 0 &&
        turn.userMessage === failed.userMessage,
    );

  /** The worker, unless a cancel or a new message took it over since the turn failed. */
  const readIfWaiting = (
    delegation: AgentDelegation,
    failed: ThreadTurn,
  ): AgentDelegation | null => {
    const latest = readDelegationByDelegationId(db, delegation.id);
    return latest?.status === "running" &&
      !hasRunningTurnOnThread(db, latest.childThreadId) &&
      turnsOf(latest).at(-1)?.id === failed.id
      ? latest
      : null;
  };

  const listCandidates = (
    delegation: AgentDelegation,
    { size, effort }: ModelFallback,
  ): ReadonlyArray<ModelSelection> => {
    const projectId = readThreadById(db, delegation.parentThreadId)?.projectId;
    const tiers = resolveEffectiveModelTiers(
      readScopedModelTierConfigs(db),
      omitUndefined({ projectId, agentId: delegation.agentId }),
    );
    if (size === undefined || !tiers.enabled) return [];

    const { helperModels } = delegation.modelSelection;
    return fallbackSizes(size).flatMap((candidate) => {
      const seat = slotValue(tiers.sizes[candidate]);
      return seat
        ? [{ ...omitUndefined({ helperModels }), ...seat, ...omitUndefined({ effort }) }]
        : [];
    });
  };

  const blockReason = (
    delegation: AgentDelegation,
    selection: ModelSelection,
    snapshots: ReadonlyArray<ProviderSnapshot>,
  ): string | null => {
    const provider = snapshots.find((snapshot) => snapshot.id === selection.providerId);
    if (!provider) return "Its provider is not set up on this machine.";
    if (!provider.enabled) return "Its provider is disabled.";
    if (!isUsableProvider(provider)) return `Its provider is ${provider.status}.`;
    const agent = delegation.agentId ? readAgentById(db, delegation.agentId) : null;
    return makeDelegationPolicy(db, { parentThreadId: delegation.parentThreadId, agent }).check(
      selection,
    );
  };

  const save = (
    delegation: AgentDelegation,
    modelSelection: ModelSelection,
    modelFallback: ModelFallback,
  ): AgentDelegation => {
    const next: AgentDelegation = { ...delegation, modelSelection, modelFallback };
    db.transaction(() => {
      saveWorkerModel(db, delegation.id, modelSelection);
      saveModelFallback(db, delegation.id, modelFallback);
    })();
    eventBus.publishSync({ kind: "agent.delegation.upserted", delegation: next });
    return next;
  };

  const startAgain = Effect.fn("AgentService.restartWorkerOnModel")(function* (
    failed: ThreadTurn,
    modelSelection: ModelSelection,
  ) {
    // The failed turn would otherwise reach the new model as a summary that repeats the brief.
    yield* threads.clear(failed.threadId);
    yield* threads
      .sendTurn(
        failed.threadId,
        {
          prompt: failed.userMessage,
          modelSelection,
          ...omitUndefined({ attachments: failed.attachments, promptChips: failed.promptChips }),
        },
        { origin: "agent" },
      )
      .pipe(Effect.retry(START_RETRY));
  });

  const switchModel = Effect.fn("AgentService.switchWorkerModel")(function* (
    failed: ThreadTurn,
    delegation: AgentDelegation,
  ) {
    const before = delegation.modelFallback ?? { ruledOut: [] };
    let fallback: ModelFallback = {
      ...before,
      ruledOut: [
        ...before.ruledOut,
        ruleOut(delegation.modelSelection, failed.error ?? "Its provider is out of quota."),
      ],
    };
    const snapshots = yield* providers.listSnapshots();

    for (const candidate of listCandidates(delegation, fallback)) {
      if (isRuledOut(fallback, candidate)) continue;
      const waiting = readIfWaiting(delegation, failed);
      if (!waiting) return;

      const blocked = blockReason(waiting, candidate, snapshots);
      if (blocked === null) {
        save(waiting, candidate, fallback);
        const started = yield* startAgain(failed, candidate).pipe(Effect.result);
        if (started._tag === "Success") {
          logRuntimeEvent({
            event: "worker.model_fallback",
            threadId: waiting.childThreadId,
            delegationId: waiting.id,
          });
          if (readDelegationByDelegationId(db, waiting.id)?.status === "canceled")
            yield* threads.interrupt(waiting.childThreadId).pipe(Effect.ignore);
          return;
        }
        fallback = {
          ...fallback,
          ruledOut: [...fallback.ruledOut, ruleOut(candidate, started.failure.message)],
        };
        continue;
      }
      fallback = { ...fallback, ruledOut: [...fallback.ruledOut, ruleOut(candidate, blocked)] };
    }

    const waiting = readIfWaiting(delegation, failed);
    if (!waiting) return;
    const exhausted = save(waiting, waiting.modelSelection, fallback);
    const error = [
      "Out of quota.",
      describeExhaustedModels(fallback),
      ...(fallback.size === undefined ? [NO_FALLBACK_NOTE] : []),
    ].join(" ");
    settleWorker({ ...failed, error }, exhausted);
  });

  return (failed: ThreadTurn, delegation: AgentDelegation): void => {
    if (!didNoWork(delegation, failed)) {
      settleWorker(failed, delegation);
      return;
    }
    const switching = switchModel(failed, delegation).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning(
          `Worker ${delegation.key ?? delegation.id} could not fall back to another model.`,
          cause,
        ).pipe(
          Effect.andThen(
            Effect.sync(() => {
              const waiting = readIfWaiting(delegation, failed);
              if (waiting) settleWorker(failed, waiting);
            }),
          ),
        ),
      ),
    );
    Effect.runFork(Effect.forkIn(switching, scope));
  };
};
