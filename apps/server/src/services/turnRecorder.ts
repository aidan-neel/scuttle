import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import type {
  ActivityItem,
  PendingApproval,
  ServerPushEvent,
  Thread,
  ThreadStatus,
  ThreadTurn,
  TurnUsage,
} from "@scuttle/contracts";
import { ActivityId, ApprovalId, type ThreadId } from "@scuttle/shared/ids";
import { paragraphSeparator } from "../providers/assistantTextJoin.ts";
import type { HarnessEvent } from "../providers/types.ts";
import type * as EventBus from "./EventBus.ts";
import { type PreTurnBudget, withContextBreakdown } from "./contextBudgetTelemetry.ts";
import type { LiveActivityBuffer, PendingActivityRows } from "./liveActivityBuffer.ts";
import type { LiveTracker } from "./live/liveTracker.ts";
import type { LiveTurnBuffer } from "./liveTurnBuffer.ts";
import { readThreadById, readTurnById } from "./threadStore.ts";
import { carryContextWindow, recordTurnTotals } from "./turnCost.ts";
import type { ActiveRun, PendingApprovalResolver } from "./turnRunner.ts";
import { insertApprovalRow, upsertActivityRow, updateActivityRow } from "./turnRunnerHelpers.ts";

type HarnessEventOf<K extends HarnessEvent["kind"]> = Extract<HarnessEvent, { readonly kind: K }>;

// A usage broadcast carries the whole thread and turn, and providers report usage per delta,
// so usage is saved and broadcast together at most this often.
const USAGE_BROADCAST_INTERVAL_MS = 500;

/** Everything settlement writes with the turn, computed before the transaction and replay-safe. */
interface SettlementBatch {
  readonly usage:
    | {
        readonly encoded: string;
        readonly totals: TurnUsage | undefined;
        readonly latest: TurnUsage | undefined;
      }
    | undefined;
  readonly inserts: PendingActivityRows["inserts"];
  readonly updates: PendingActivityRows["updates"];
  readonly finalized: ReadonlyArray<ActivityItem>;
  readonly events: ReadonlyArray<ServerPushEvent>;
}

export const makeTurnRecorder = (input: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly liveTurnBuffer: LiveTurnBuffer;
  readonly liveActivityBuffer: LiveActivityBuffer;
  readonly recordLiveOutput?: LiveTracker["recordOutput"] | undefined;
  readonly pendingApprovals: Map<string, PendingApprovalResolver>;
  readonly updateThreadStatus: (threadId: ThreadId, status: ThreadStatus) => Thread | null;
  readonly thread: Thread;
  readonly turn: ThreadTurn;
  readonly turnEpoch: number;
  readonly run: ActiveRun;
  readonly contextBudget?: PreTurnBudget | undefined;
  readonly isClosed: () => boolean;
}) => {
  const {
    db,
    eventBus,
    liveTurnBuffer,
    liveActivityBuffer,
    recordLiveOutput,
    pendingApprovals,
    updateThreadStatus,
    thread,
    turn,
    turnEpoch,
    run,
    contextBudget,
    isClosed,
  } = input;
  const startedMs = Date.parse(turn.startedAt);
  let assistantText = "";
  let thinkingText = "";
  let needsParagraphBreak = false;
  let activitySeq = 0;
  const activitiesByKey = new Map<string, ActivityItem>();
  let thinkingActivityKey: string | null = null;
  let currentPhase: "thinking" | "working" = "thinking";
  let latestUsage: TurnUsage | undefined;
  let turnTotals: TurnUsage | undefined;
  let firstTokenMs: number | undefined;
  let usageBroadcastAt = Date.now();
  let pendingUsageBroadcast: ReturnType<typeof setTimeout> | undefined;
  let unsavedUsage:
    | {
        readonly encoded: string;
        readonly totals: TurnUsage | undefined;
        readonly latest: TurnUsage | undefined;
      }
    | undefined;
  let savedUsageKey: string | undefined;
  let savedTotalsKey: string | undefined;

  const closeThinkingIfOpen = () => {
    if (!thinkingActivityKey) return;
    const item = activitiesByKey.get(thinkingActivityKey);
    thinkingActivityKey = null;
    if (!item || item.status !== "running") return;
    const now = new Date().toISOString();
    const updated: ActivityItem = {
      ...item,
      status: "completed",
      completedAt: now,
      durationMs: Math.max(0, Date.parse(now) - Date.parse(item.startedAt)),
    };
    activitiesByKey.set(item.id, updated);
    liveActivityBuffer.update(updated);
    eventBus.publishSync({ kind: "turn.activity", activity: updated });
  };

  const ensureThinkingActivity = () => {
    if (thinkingActivityKey) return;
    const id = ActivityId.make(crypto.randomUUID());
    activitySeq += 1;
    const item: ActivityItem = {
      id,
      turnId: turn.id,
      threadId: thread.id,
      kind: "thinking",
      label: "Thought",
      activeLabel: "Thinking",
      status: "running",
      startedAt: new Date().toISOString(),
    };
    thinkingActivityKey = id;
    activitiesByKey.set(id, item);
    liveActivityBuffer.insert(activitySeq, item);
    eventBus.publishSync({ kind: "turn.activity", activity: item });
  };

  const markFirstToken = () => {
    if (firstTokenMs === undefined) firstTokenMs = Math.max(0, Date.now() - startedMs);
  };

  const publishCurrentTurn = (modelSelection: Thread["modelSelection"]) => {
    const currentTurn = readTurnById(db, turn.id, modelSelection);
    if (currentTurn) eventBus.publishSync({ kind: "turn.upserted", turn: currentTurn });
  };

  const saveUsage = () => {
    if (unsavedUsage === undefined) return;
    const { encoded, totals } = unsavedUsage;
    unsavedUsage = undefined;
    const totalsKey = totals === undefined ? "" : JSON.stringify(totals);
    if (encoded === savedUsageKey && totalsKey === savedTotalsKey) return;
    savedUsageKey = encoded;
    savedTotalsKey = totalsKey;
    db.transaction(() => {
      db.query("UPDATE turns SET usage_json = ? WHERE id = ?").run(encoded, turn.id);
      if (totals) recordTurnTotals(db, turn.id, totals);
      db.query(
        "UPDATE threads SET last_usage_json = ?, updated_at = ? WHERE id = ? AND session_epoch = ?",
      ).run(encoded, new Date().toISOString(), thread.id, turnEpoch);
    })();
  };

  const broadcastUsage = () => {
    clearTimeout(pendingUsageBroadcast);
    pendingUsageBroadcast = undefined;
    usageBroadcastAt = Date.now();
    saveUsage();
    liveTurnBuffer.flush(turn.id);
    liveActivityBuffer.flushTurn(turn.id);
    const refreshed = readThreadById(db, thread.id);
    if (!refreshed) return;
    eventBus.publishSync({ kind: "thread.upserted", thread: refreshed });
    publishCurrentTurn(refreshed.modelSelection);
  };

  const scheduleUsageBroadcast = () => {
    if (pendingUsageBroadcast !== undefined) return;
    const wait = usageBroadcastAt + USAGE_BROADCAST_INTERVAL_MS - Date.now();
    if (wait <= 0) return broadcastUsage();
    pendingUsageBroadcast = setTimeout(() => {
      if (isClosed()) saveUsage();
      else broadcastUsage();
    }, wait);
  };

  const recordSession = (event: HarnessEventOf<"session">) => {
    const changed = db
      .query(
        `UPDATE threads SET provider_session_id = ?, updated_at = ?
         WHERE id = ? AND session_epoch = ? AND provider_session_id IS NOT ?`,
      )
      .run(
        event.providerSessionId,
        new Date().toISOString(),
        thread.id,
        turnEpoch,
        event.providerSessionId,
      );
    if (changed.changes === 0) return;

    const refreshed = readThreadById(db, thread.id);
    if (refreshed) eventBus.publishSync({ kind: "thread.upserted", thread: refreshed });
  };

  const appendThinking = (event: HarnessEventOf<"thinking.delta">) => {
    markFirstToken();
    ensureThinkingActivity();
    const offset = thinkingText.length;
    thinkingText += event.text;
    liveTurnBuffer.update(turn.id, assistantText, thinkingText);
    eventBus.publishSync({
      kind: "turn.delta",
      threadId: thread.id,
      turnId: turn.id,
      channel: "thinking",
      delta: event.text,
      offset,
    });
  };

  const appendAssistant = (event: HarnessEventOf<"assistant.delta">) => {
    markFirstToken();
    closeThinkingIfOpen();
    let delta = event.text;
    if (needsParagraphBreak && delta.length > 0) {
      needsParagraphBreak = false;
      delta = paragraphSeparator(assistantText, delta) + delta;
    }

    const offset = assistantText.length;
    assistantText += delta;
    liveTurnBuffer.update(turn.id, assistantText, thinkingText);
    eventBus.publishSync({
      kind: "turn.delta",
      threadId: thread.id,
      turnId: turn.id,
      channel: "assistant",
      delta,
      offset,
    });
  };

  const replaceAssistant = (event: HarnessEventOf<"assistant.replace">) => {
    closeThinkingIfOpen();
    needsParagraphBreak = false;
    assistantText = event.text;
    liveTurnBuffer.update(turn.id, assistantText, thinkingText);
    liveTurnBuffer.flush(turn.id);
    liveActivityBuffer.flushTurn(turn.id);

    const refreshed = readThreadById(db, thread.id);
    if (refreshed) publishCurrentTurn(refreshed.modelSelection);
  };

  const startActivity = (event: HarnessEventOf<"activity.started">) => {
    closeThinkingIfOpen();
    if (event.activityKind !== "thinking" && assistantText.length > 0) {
      needsParagraphBreak = true;
    }
    if (currentPhase !== "working" && !run.superseded) {
      currentPhase = "working";
      updateThreadStatus(thread.id, {
        kind: "running",
        startedAt: turn.startedAt,
        phase: "working",
      });
    }
    if (activitiesByKey.has(event.key)) return;

    activitySeq += 1;
    const item: ActivityItem = {
      id: ActivityId.make(crypto.randomUUID()),
      turnId: turn.id,
      threadId: thread.id,
      kind: event.activityKind,
      label: event.label,
      activeLabel: event.activeLabel,
      ...(event.detail ? { detail: event.detail } : {}),
      status: "running",
      startedAt: new Date().toISOString(),
    };
    activitiesByKey.set(event.key, item);
    liveActivityBuffer.insert(activitySeq, item);
    eventBus.publishSync({ kind: "turn.activity", activity: item });
  };

  const updateActivity = (event: HarnessEventOf<"activity.updated">) => {
    const item = activitiesByKey.get(event.key);
    if (!item) return;

    const now = new Date().toISOString();
    const finished = event.status === "completed" || event.status === "failed";
    const durationMs = finished
      ? (event.durationMs ?? Math.max(0, Date.parse(now) - Date.parse(item.startedAt)))
      : item.durationMs;
    const updated: ActivityItem = {
      ...item,
      status: event.status,
      label: event.label ?? item.label,
      activeLabel: event.activeLabel ?? item.activeLabel,
      ...omitUndefined({ detail: event.detail }),
      ...(finished ? { completedAt: now } : {}),
      ...omitUndefined({ durationMs }),
    };
    activitiesByKey.set(event.key, updated);
    liveActivityBuffer.update(updated);
    eventBus.publishSync({ kind: "turn.activity", activity: updated });
  };

  const recordOutput = (event: HarnessEventOf<"activity.output">) => {
    const item = activitiesByKey.get(event.key);
    if (item?.status !== "running") return;
    recordLiveOutput?.(thread.id, item.id, event.text, event.mode);
  };

  const requestApproval = (event: HarnessEventOf<"approval.requested">) => {
    const approvalId = ApprovalId.make(crypto.randomUUID());
    const approval: PendingApproval = {
      id: approvalId,
      threadId: thread.id,
      turnId: turn.id,
      kind: event.approvalKind,
      title: event.title,
      ...omitUndefined({
        description: event.description || undefined,
        command: event.command || undefined,
      }),
      options: [...event.options],
      ...(event.questions ? { questions: [...event.questions] } : {}),
      status: "pending",
      createdAt: new Date().toISOString(),
    };
    liveActivityBuffer.flushTurn(turn.id);
    insertApprovalRow(db, approval);
    pendingApprovals.set(approvalId, {
      threadId: thread.id,
      turnId: turn.id,
      resolve: event.resolve,
    });

    eventBus.publishSync({ kind: "approval.updated", approval });
    updateThreadStatus(thread.id, { kind: "needs-input", approvalId });
  };

  const recordUsage = (event: HarnessEventOf<"usage">) => {
    latestUsage = withContextBreakdown(
      carryContextWindow(event.usage, thread.lastUsage),
      contextBudget,
      assistantText.length + thinkingText.length,
    );
    if (event.turnTotals) turnTotals = event.turnTotals;
    unsavedUsage = {
      encoded: JSON.stringify(latestUsage),
      totals: event.turnTotals ?? unsavedUsage?.totals,
      latest: latestUsage,
    };
    scheduleUsageBroadcast();
  };

  const handleEvent = (event: HarnessEvent) => {
    if (event.kind === "approval.requested" && (isClosed() || run.controller.signal.aborted)) {
      event.resolve({ optionId: "decline", dismissed: true });
      return;
    }
    if (isClosed()) return;
    switch (event.kind) {
      case "session":
        return recordSession(event);
      case "thinking.delta":
        return appendThinking(event);
      case "assistant.delta":
        return appendAssistant(event);
      case "assistant.replace":
        return replaceAssistant(event);
      case "activity.started":
        return startActivity(event);
      case "activity.updated":
        return updateActivity(event);
      case "activity.output":
        return recordOutput(event);
      case "approval.requested":
        return requestApproval(event);
      case "usage":
        return recordUsage(event);
    }
  };

  const finishActivity = (
    item: ActivityItem,
    status: "completed" | "failed",
    completedAt: string,
  ): ActivityItem => ({
    ...item,
    status,
    completedAt,
    durationMs: Math.max(0, Date.parse(completedAt) - Date.parse(item.startedAt)),
  });

  const usageKey = (totals: TurnUsage | undefined): string =>
    totals === undefined ? "" : JSON.stringify(totals);

  const prepareSettlement = (
    completedAt: string,
    finalStatus: "completed" | "failed",
  ): SettlementBatch => {
    const finalized: Array<ActivityItem> = [];
    const thinkingId = thinkingActivityKey;
    if (thinkingId !== null) {
      const thinking = activitiesByKey.get(thinkingId);
      if (thinking?.status === "running") {
        finalized.push(finishActivity(thinking, "completed", completedAt));
      }
    }
    for (const item of activitiesByKey.values()) {
      if (item.status !== "running" || item.id === thinkingId) continue;
      finalized.push(finishActivity(item, finalStatus, completedAt));
    }

    const pending = liveActivityBuffer.pendingTurnRows(turn.id);
    const finalById = new Map(finalized.map((item) => [item.id, item]));
    const insertedIds = new Set(pending.inserts.map((entry) => entry.item.id));
    const updatedIds = new Set(pending.updates.map((item) => item.id));
    const inserts = pending.inserts.map((entry) => ({
      seq: entry.seq,
      item: finalById.get(entry.item.id) ?? entry.item,
    }));
    const updates = pending.updates.map((item) => finalById.get(item.id) ?? item);
    for (const item of finalized) {
      if (insertedIds.has(item.id) || updatedIds.has(item.id)) continue;
      updates.push(item);
    }

    const usage =
      unsavedUsage !== undefined &&
      (unsavedUsage.encoded !== savedUsageKey || usageKey(unsavedUsage.totals) !== savedTotalsKey)
        ? unsavedUsage
        : undefined;

    return {
      usage,
      inserts,
      updates,
      finalized,
      events: finalized.map((activity) => ({ kind: "turn.activity", activity })),
    };
  };

  const applySettlement = (batch: SettlementBatch): ReadonlyArray<ServerPushEvent> => {
    // The usage row, turn text, and thread usage land in the caller's final outcome update, so only
    // the cost breakdown (which that update never writes) is persisted here.
    if (batch.usage?.totals) recordTurnTotals(db, turn.id, batch.usage.totals);
    for (const entry of batch.inserts) upsertActivityRow(db, entry.seq, entry.item);
    for (const item of batch.updates) updateActivityRow(db, item);
    if (batch.usage === undefined) return [];

    const refreshed = readThreadById(db, thread.id);
    if (!refreshed) return [];
    const events: Array<ServerPushEvent> = [{ kind: "thread.upserted", thread: refreshed }];
    const currentTurn = readTurnById(db, turn.id, refreshed.modelSelection);
    if (currentTurn) {
      const overlaid = liveTurnBuffer.overlayTurn(currentTurn);
      events.push({
        kind: "turn.upserted",
        turn:
          batch.usage.latest === undefined ? overlaid : { ...overlaid, usage: batch.usage.latest },
      });
    }
    return events;
  };

  const commitSettlement = (batch: SettlementBatch): void => {
    if (batch.usage !== undefined) {
      savedUsageKey = batch.usage.encoded;
      savedTotalsKey = usageKey(batch.usage.totals);
    }
    unsavedUsage = undefined;
    clearTimeout(pendingUsageBroadcast);
    pendingUsageBroadcast = undefined;
    thinkingActivityKey = null;

    const finalById = new Map(batch.finalized.map((item) => [item.id, item]));
    for (const [key, item] of activitiesByKey) {
      const done = finalById.get(item.id);
      if (done !== undefined) activitiesByKey.set(key, done);
    }
    liveActivityBuffer.forgetTurn(turn.id);
  };

  return {
    handleEvent,
    prepareSettlement,
    applySettlement,
    commitSettlement,
    output: () => ({ assistantText, thinkingText, latestUsage, turnTotals, firstTokenMs }),
  };
};
