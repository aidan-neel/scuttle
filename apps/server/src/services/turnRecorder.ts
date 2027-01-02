import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import type {
  ActivityItem,
  ServerPushEvent,
  Thread,
  ThreadStatus,
  ThreadTurn,
  TurnUsage,
} from "@scuttle/contracts";
import { ActivityId, type ThreadId } from "@scuttle/shared/ids";
import { paragraphSeparator } from "../providers/assistantTextJoin.ts";
import type { HarnessEvent } from "../providers/types.ts";
import type * as EventBus from "./EventBus.ts";
import { type PreTurnBudget, withContextBreakdown } from "./contextBudgetTelemetry.ts";
import type { LiveActivityBuffer, PendingActivityRows } from "./liveActivityBuffer.ts";
import type { LiveTracker } from "./live/liveTracker.ts";
import { type LiveTurnBuffer, Transcript } from "./liveTurnBuffer.ts";
import { noteCompaction } from "./agent/turnContextEffects.ts";
import { logRuntimeEvent } from "./runtimeLog.ts";
import { readThreadById, readTurnById } from "./threadStore.ts";
import { carryContextWindow, recordTurnTotals } from "./turnCost.ts";
import type { ActiveRun, PendingApprovalResolver } from "./turnRunner.ts";
import { recordTurnApprovalRequest } from "./turnApprovalRequests.ts";
import { upsertActivityRow, updateActivityRow } from "./turnRunnerHelpers.ts";
import { finishActivity, makeTurnThoughts } from "./turnThoughts.ts";
import { makeTurnToolContext } from "./turnToolContext.ts";

type HarnessEventOf<K extends HarnessEvent["kind"]> = Extract<HarnessEvent, { readonly kind: K }>;

// Each broadcast carries the entire turn and thread, even when usage updates per delta.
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
  /** The model's text stays private, and only `say` reaches the user. */
  readonly speaksThroughTools?: boolean;
  readonly onUsageSaved?: () => void;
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
    speaksThroughTools = false,
    isClosed,
  } = input;
  const startedMs = Date.parse(turn.startedAt);
  let assistantText = new Transcript();
  const thinkingText = new Transcript();
  let lastDeltaAt = -Infinity;
  let needsParagraphBreak = false;
  const toolContext = makeTurnToolContext();
  let activitySeq = 0;
  const activitiesByKey = new Map<string, ActivityItem>();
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

  const insertActivity = (key: string, item: ActivityItem) => {
    activitySeq += 1;
    activitiesByKey.set(key, item);
    liveActivityBuffer.insert(activitySeq, item);
    eventBus.publishSync({ kind: "turn.activity", activity: item });
  };

  const publishActivity = (key: string, item: ActivityItem) => {
    activitiesByKey.set(key, item);
    liveActivityBuffer.update(item);
    eventBus.publishSync({ kind: "turn.activity", activity: item });
  };

  const thoughts = makeTurnThoughts(turn, {
    read: (key) => activitiesByKey.get(key),
    hold: (key, item) => activitiesByKey.set(key, item),
    insert: insertActivity,
    publish: publishActivity,
  });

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
      if (run.superseded) return;
      db.query(
        "UPDATE threads SET last_usage_json = ?, updated_at = ? WHERE id = ? AND session_epoch = ?",
      ).run(encoded, new Date().toISOString(), thread.id, turnEpoch);
    })();
    if (!isClosed()) input.onUsageSaved?.();
  };

  const broadcastUsage = () => {
    clearTimeout(pendingUsageBroadcast);
    pendingUsageBroadcast = undefined;
    usageBroadcastAt = Date.now();
    saveUsage();
    const refreshed = readThreadById(db, thread.id);
    if (!refreshed) return;
    eventBus.publishSync({ kind: "thread.upserted", thread: refreshed });
    if (Date.now() - lastDeltaAt < 250) return;
    liveTurnBuffer.flush(turn.id);
    liveActivityBuffer.flushTurn(turn.id);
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
    if (run.controller.signal.aborted && event.fresh) return;
    const changed = db
      .query(
        `UPDATE threads SET provider_session_id = ?, last_context_hash = CASE WHEN provider_session_id IS NULL THEN NULL ELSE 'pending' END, updated_at = ?
         WHERE id = ? AND session_epoch = ? AND (provider_session_id IS NOT ? OR ?)`,
      )
      .run(
        event.providerSessionId,
        new Date().toISOString(),
        thread.id,
        turnEpoch,
        event.providerSessionId,
        Number(event.fresh === true),
      );
    if (changed.changes === 0) return;
    if (thread.providerSessionId)
      logRuntimeEvent({ event: "session.reset", threadId: thread.id, turnId: turn.id });
    const refreshed = readThreadById(db, thread.id);
    if (refreshed) eventBus.publishSync({ kind: "thread.upserted", thread: refreshed });
  };

  const appendThinking = (event: HarnessEventOf<"thinking.delta">) => {
    markFirstToken();
    thoughts.think();
    const offset = thinkingText.length;
    thinkingText.append(event.text);
    lastDeltaAt = Date.now();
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

  const publishAssistant = (delta: string) => {
    const offset = assistantText.length;
    assistantText.append(delta);
    lastDeltaAt = Date.now();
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

  const appendAssistant = (event: HarnessEventOf<"assistant.delta">) => {
    markFirstToken();
    if (speaksThroughTools) return thoughts.note(event.text);
    thoughts.close();
    let delta = event.text;
    if (needsParagraphBreak && delta.length > 0) {
      needsParagraphBreak = false;
      delta = paragraphSeparator(assistantText.read(), delta) + delta;
    }
    publishAssistant(delta);
  };

  /** Sends the user one message. The blank line after it lets clients show it while work goes on. */
  const say = (message: string): boolean => {
    if (isClosed() || run.controller.signal.aborted) return false;
    thoughts.close();
    publishAssistant(`${message.trim()}\n\n`);
    return true;
  };

  const replaceAssistant = (event: HarnessEventOf<"assistant.replace">) => {
    thoughts.close();
    if (speaksThroughTools) {
      // The CLI's own words, such as a usage limit notice, are not the lead's notes.
      if (event.author === "harness") say(event.text);
      else thoughts.note(event.text);
      return;
    }
    needsParagraphBreak = false;
    assistantText = new Transcript();
    assistantText.append(event.text);
    liveTurnBuffer.update(turn.id, assistantText, thinkingText);
    liveTurnBuffer.flush(turn.id);
    liveActivityBuffer.flushTurn(turn.id);

    const refreshed = readThreadById(db, thread.id);
    if (refreshed) publishCurrentTurn(refreshed.modelSelection);
  };

  const startActivity = (event: HarnessEventOf<"activity.started">) => {
    thoughts.close();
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

    insertActivity(event.key, {
      id: ActivityId.make(crypto.randomUUID()),
      turnId: turn.id,
      threadId: thread.id,
      kind: event.activityKind,
      label: event.label,
      activeLabel: event.activeLabel,
      ...(event.detail ? { detail: event.detail } : {}),
      status: "running",
      startedAt: new Date().toISOString(),
    });
  };

  const updateActivity = (event: HarnessEventOf<"activity.updated">) => {
    const item = activitiesByKey.get(event.key);
    if (!item) return;
    if (item.kind === "compaction" && event.status === "completed" && !run.superseded) {
      run.compacted = true;
      noteCompaction(db, thread.id, turnEpoch);
    }
    const now = new Date().toISOString();
    const finished = event.status === "completed" || event.status === "failed";
    const durationMs = finished
      ? (event.durationMs ?? Math.max(0, Date.parse(now) - Date.parse(item.startedAt)))
      : item.durationMs;
    publishActivity(event.key, {
      ...item,
      status: event.status,
      label: event.label ?? item.label,
      activeLabel: event.activeLabel ?? item.activeLabel,
      ...omitUndefined({ detail: event.detail }),
      ...(finished ? { completedAt: now } : {}),
      ...omitUndefined({ durationMs }),
    });
  };

  const recordOutput = (event: HarnessEventOf<"activity.output">) => {
    const item = activitiesByKey.get(event.key);
    if (item?.status !== "running") return;
    recordLiveOutput?.(thread.id, item.id, event.text, event.mode);
  };

  const requestApproval = (event: HarnessEventOf<"approval.requested">) => {
    liveActivityBuffer.flushTurn(turn.id);
    recordTurnApprovalRequest({
      assistantMessageOffset: assistantText.length,
      db,
      eventBus,
      pendingApprovals,
      updateThreadStatus,
      thread,
      turnId: turn.id,
      event,
    });
  };

  /** Everything the model wrote, which is what its context holds, shown to the user or not. */
  const writtenChars = () => assistantText.length + thinkingText.length + thoughts.noteChars();

  const recordUsage = (event: HarnessEventOf<"usage">) => {
    latestUsage = withContextBreakdown(
      carryContextWindow(event.usage, thread.lastUsage),
      contextBudget,
      writtenChars(),
      toolContext.chars(),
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
    toolContext.record(event);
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

  const usageKey = (totals: TurnUsage | undefined): string =>
    totals === undefined ? "" : JSON.stringify(totals);

  const prepareSettlement = (
    completedAt: string,
    finalStatus: "completed" | "failed",
  ): SettlementBatch => {
    const finalized: Array<ActivityItem> = [];
    const thinkingId = thoughts.openKey();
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
    thoughts.release();

    const finalById = new Map(batch.finalized.map((item) => [item.id, item]));
    for (const [key, item] of activitiesByKey) {
      const done = finalById.get(item.id);
      if (done !== undefined) activitiesByKey.set(key, done);
    }
    liveActivityBuffer.forgetTurn(turn.id);
  };

  return {
    handleEvent,
    say,
    prepareSettlement,
    applySettlement,
    commitSettlement,
    output: () => ({
      assistantText: assistantText.read(),
      thinkingText: thinkingText.read(),
      lastNote: thoughts.lastNote(),
      noteChars: thoughts.noteChars(),
      toolChars: toolContext.chars(),
      latestUsage,
      turnTotals,
      firstTokenMs,
    }),
  };
};
