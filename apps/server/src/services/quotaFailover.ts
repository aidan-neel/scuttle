import type { Database } from "bun:sqlite";
import {
  type ModelSelection,
  mostConstrainedWindow,
  type ProviderSnapshot,
  type ProviderUsageLimitSnapshot,
  type QuotaHandoff,
  resolveEffectiveModelTiers,
  type Thread,
  type ThreadTurn,
  type TurnStatus,
  type UsageLimitWindow,
  windowLimitsModel,
} from "@scuttle/contracts";
import { ActivityId } from "@scuttle/shared/ids";
import { omitUndefined } from "@scuttle/shared/object";
import { readAgentByPrimaryThreadId } from "./agent/agentStore.ts";
import { readDelegationByChildThreadId } from "./agent/agentWorkStore.ts";
import { buildCompactionSummary } from "./compactionSummary.ts";
import type * as EventBus from "./EventBus.ts";
import { readScopedModelTierConfigs } from "./modelStack/modelTierStore.ts";
import { readModelStackPolicy } from "./modelStack/presetStore.ts";
import { takeQuotaFailure } from "./quotaFailures.ts";
import { insertQuotaHandoff, listQuotaHandoffs } from "./quotaHandoffStore.ts";
import type { SessionRollovers } from "./sessionRollover.ts";
import { readThreadById, readTurnsForThread } from "./threadStore.ts";
import { readTurnById } from "./turnQueries.ts";
import { insertActivityRow } from "./turnRunnerHelpers.ts";
import { pickQuotaRelief } from "./usage/limits/quotaRelief.ts";

export interface QuotaFailoverDeps {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly providers: () => ReadonlyArray<ProviderSnapshot>;
  readonly limits: () => ReadonlyArray<ProviderUsageLimitSnapshot>;
  readonly isDisposed: () => boolean;
}

const mostUsedWindow = (
  selection: ModelSelection,
  limits: ReadonlyArray<ProviderUsageLimitSnapshot>,
): UsageLimitWindow | undefined =>
  mostConstrainedWindow(
    (limits.find((entry) => entry.providerId === selection.providerId)?.windows ?? []).filter(
      (window) => windowLimitsModel(window, selection.model),
    ),
  );

/** Moves a thread to another account when its own is out of quota, or close to it. */
export const makeQuotaFailover = (deps: QuotaFailoverDeps) => {
  const { db, eventBus } = deps;

  /** Workers have their own fallback, and another machine's accounts are not ours to choose. */
  const movableThread = (threadId: string): Thread | null => {
    const thread = readThreadById(db, threadId);
    if (!thread || thread.environment !== undefined) return null;
    return readDelegationByChildThreadId(db, threadId) === null ? thread : null;
  };

  const leftSinceLastReply = (thread: Thread, turns: ReadonlyArray<ThreadTurn>) => {
    const lastReply = turns.findLast((turn) => turn.status === "completed")?.startedAt ?? "";
    return listQuotaHandoffs(db, thread.id)
      .filter((handoff) => handoff.createdAt > lastReply)
      .map((handoff) => handoff.from.providerId);
  };

  const noteSwitch = (thread: Thread, turnId: ThreadTurn["id"], handoff: QuotaHandoff) => {
    const name = (id: string) => deps.providers().find((entry) => entry.id === id)?.name ?? id;
    const window = handoff.window ? ` (${handoff.window.label})` : "";
    const cause = handoff.trigger === "capped" ? "is out of quota" : "is close to its limit";
    const seq =
      db
        .query<{ readonly next: number }, [string]>(
          "SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM activities WHERE turn_id = ?",
        )
        .get(turnId)?.next ?? 1;
    insertActivityRow(db, seq, {
      id: ActivityId.make(crypto.randomUUID()),
      turnId,
      threadId: thread.id,
      kind: "tool",
      label: `Switched to ${name(handoff.to.providerId)}`,
      activeLabel: "Switching accounts",
      detail: `${name(handoff.from.providerId)} ${cause}${window}. Continuing with ${handoff.to.model}.`,
      status: "completed",
      startedAt: handoff.createdAt,
      completedAt: handoff.createdAt,
    });
  };

  const move = (
    thread: Thread,
    turnId: ThreadTurn["id"],
    trigger: QuotaHandoff["trigger"],
    minRemainingPercent: number,
  ): boolean => {
    const limits = deps.limits();
    const turns = readTurnsForThread(db, thread);
    const from = thread.modelSelection;
    const agentId = readAgentByPrimaryThreadId(db, thread.id)?.id;
    const relief = pickQuotaRelief({
      from,
      providers: deps.providers(),
      limits,
      tiers: resolveEffectiveModelTiers(
        readScopedModelTierConfigs(db),
        omitUndefined({ projectId: thread.projectId, agentId }),
      ),
      minRemainingPercent,
      leftProviderIds: leftSinceLastReply(thread, turns),
    });
    if (!relief) return false;

    const window = mostUsedWindow(from, limits);
    const to = relief.selection;
    const handoff: QuotaHandoff = {
      id: crypto.randomUUID(),
      threadId: thread.id,
      turnId,
      trigger,
      relief: relief.kind,
      from,
      to,
      ...(window
        ? {
            window: {
              label: window.label,
              usedPercent: window.usedPercent,
              ...omitUndefined({ resetsAt: window.resetsAt }),
            },
          }
        : {}),
      summary: buildCompactionSummary({ db, thread, turns }),
      createdAt: new Date().toISOString(),
    };
    db.transaction(() => {
      insertQuotaHandoff(db, handoff);
      noteSwitch(thread, turnId, handoff);
      db.query(
        "UPDATE threads SET provider_id = ?, provider_kind = ?, model = ?, effort = ?, updated_at = ? WHERE id = ?",
      ).run(
        to.providerId,
        to.providerKind,
        to.model,
        to.effort ?? null,
        handoff.createdAt,
        thread.id,
      );
    })();

    const updated = readThreadById(db, thread.id);
    if (updated) eventBus.publishSync({ kind: "thread.upserted", thread: updated });
    const turn = readTurnById(db, turnId, from);
    if (turn) eventBus.publishSync({ kind: "turn.upserted", turn });
    return true;
  };

  /** True once the thread sits on another account and the failed turn should run again. */
  const afterTurnFailed = (threadId: string, failed: ThreadTurn): boolean => {
    if (!takeQuotaFailure(db, failed.id, "thread") || failed.origin === "bounce") return false;
    const policy = readModelStackPolicy(db);
    const thread = policy && !deps.isDisposed() ? movableThread(threadId) : null;
    // A model picked while the turn ran is the user's own way out.
    if (!policy || thread?.modelSelection.providerId !== failed.modelSelection.providerId)
      return false;
    return move(thread, failed.id, "capped", policy.minSeatRemainingPercent);
  };

  /** Leaves an account between turns, while there is still room to hand over cleanly. */
  const afterTurnSettled = (threadId: string, status: TurnStatus): void => {
    const policy = status === "completed" ? readModelStackPolicy(db) : null;
    const threshold = policy?.moveAtUsedPercent;
    if (!policy || threshold == null || deps.isDisposed()) return;
    const thread = movableThread(threadId);
    if (!thread) return;
    const last = readTurnsForThread(db, thread).at(-1);
    if (!last || last.modelSelection.providerId !== thread.modelSelection.providerId) return;
    const window = mostUsedWindow(thread.modelSelection, deps.limits());
    if (!window || window.usedPercent < threshold) return;
    move(thread, last.id, "approaching", policy.minSeatRemainingPercent);
  };

  return { afterTurnFailed, afterTurnSettled };
};

type TurnRollovers = Pick<SessionRollovers, "afterTurnSettled" | "afterTurnFailed" | "inProgress">;

/** Lets a thread change accounts before the session rollover looks at the same turn. */
export const withQuotaFailover = (
  rollovers: TurnRollovers,
  failover: ReturnType<typeof makeQuotaFailover>,
): TurnRollovers => ({
  inProgress: rollovers.inProgress,
  afterTurnSettled: (threadId, status) => {
    failover.afterTurnSettled(threadId, status);
    return rollovers.afterTurnSettled(threadId, status);
  },
  afterTurnFailed: (threadId, failed) =>
    failover.afterTurnFailed(threadId, failed)
      ? Promise.resolve(true)
      : rollovers.afterTurnFailed(threadId, failed),
});
