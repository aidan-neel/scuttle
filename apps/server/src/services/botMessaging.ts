import { retryQueueId } from "./agentMessageRecovery.ts";
import { messageTargets, type MessageTarget } from "./messageDirectory.ts";
import { readRouting } from "./turnRouting.ts";
import type {
  MessageSender,
  SendTurnResult,
  ServerPushEvent,
  ThreadTurn,
} from "@scuttle/contracts";
import type { ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as AgentService from "./AgentService.ts";
import {
  clipText,
  describeBot,
  describeTurn,
  externalPrompt,
  matchBot,
  REPLY_LIMIT,
  turnReply,
} from "./botMessagingView.ts";
import * as EventBus from "./EventBus.ts";
import { listQueuedTurnsByThread } from "./threadQueueStore.ts";
import * as ThreadService from "./ThreadService.ts";
import { readThreadById } from "./threadStore.ts";
import { readTurnFinalReport, readMessageReply } from "./turnQueries.ts";

export class BotMessagingError extends Schema.TaggedError<BotMessagingError>()(
  "BotMessagingError",
  { detail: Schema.String },
) {
  override get message(): string {
    return this.detail;
  }
}

export interface MessageBotInput {
  readonly bot: string;
  readonly sender?: MessageSender | null;
  readonly replyTo?: string;
  readonly message: string;
  readonly from?: string | undefined;
  readonly waitMs?: number | undefined;
}

type ThreadEvent = Extract<
  ServerPushEvent,
  { kind: "turn.upserted" | "thread.upserted" | "queue.updated" }
>;

type WaitOutcome =
  | { readonly kind: "cancelled" }
  | { readonly kind: "settled"; readonly turn: ThreadTurn }
  | { readonly kind: "waiting"; readonly turnId: TurnId }
  | { readonly kind: "timeout"; readonly turnId: TurnId | null };

const fail = (detail: string) => new BotMessagingError({ detail });

export const makeBotMessaging = Effect.gen(function* () {
  const { db } = yield* Sqlite.SqliteDatabase;
  const agents = yield* AgentService.AgentService;
  const threads = yield* ThreadService.ThreadService;
  const eventBus = yield* EventBus.EventBus;

  const listAgents = agents.list().pipe(Effect.map((rows) => messageTargets(db, rows)));

  const summarize = (agent: MessageTarget) =>
    describeBot(
      agent,
      readThreadById(db, agent.primaryThreadId),
      listQueuedTurnsByThread(db, agent.primaryThreadId).length,
    );

  const resolveBot = Effect.fn("BotMessaging.resolveBot")(function* (target: string) {
    const match = matchBot(yield* listAgents, target);
    if (match.kind === "missing") return yield* fail(match.detail);
    return match.agent;
  });

  const listBots = Effect.fn("BotMessaging.listBots")(function* () {
    return { bots: (yield* listAgents).map(summarize) };
  });

  const readBot = Effect.fn("BotMessaging.readBot")(function* (
    target: string,
    count: number,
    replyTo?: string,
    messageId?: string,
  ) {
    const agent = yield* resolveBot(target);
    const detail = yield* threads
      .getDetail(agent.primaryThreadId)
      .pipe(Effect.mapError((error) => fail(error.message)));
    const shown = detail.turns
      .flatMap((turn) => {
        const route = turn.origin === "agent" ? readRouting(db, "turns", turn.id) : undefined;
        if (route?.kind !== "agentMessage")
          return messageId ? [] : [describeTurn(turn, readTurnFinalReport(db, turn.id))];
        if (
          turn.status === "interrupted" &&
          db
            .query("SELECT 1 FROM queued_turns WHERE thread_id=? AND id=?")
            .get(turn.threadId, retryQueueId(turn.id))
        )
          return [];
        if (route.replyTo !== replyTo || (messageId && route.messageId !== messageId)) return [];
        return [
          {
            ...describeTurn(turn, readMessageReply(db, turn.id, route.messageId)),
            messageId: route.messageId,
          },
        ];
      })
      .slice(-count);
    return {
      bot: summarize(agent),
      ...(agent.lastSummary === undefined ? {} : { lastSummary: agent.lastSummary }),
      messages: shown,
      olderMessages: detail.turns.length - shown.length,
    };
  });

  /** Buffers this thread's events from before the send, so a fast turn is never missed. */
  const watchThread = (threadId: ThreadId) => {
    const buffered: ThreadEvent[] = [];
    let listener: ((event: ThreadEvent) => void) | null = null;
    const unsubscribe = eventBus.subscribe((event) => {
      const relevant =
        (event.kind === "queue.updated" && event.threadId === threadId) ||
        (event.kind === "turn.upserted" && event.turn.threadId === threadId) ||
        (event.kind === "thread.upserted" && event.thread.id === threadId);
      if (!relevant) return;
      if (listener === null) buffered.push(event);
      else listener(event);
    });
    const listen = (next: (event: ThreadEvent) => void) => {
      listener = next;
      for (const event of buffered.splice(0)) next(event);
    };
    return { unsubscribe, listen };
  };

  const matchesMessage = (turn: ThreadTurn, id: string) => {
    const route = readRouting(db, "turns", turn.id);
    return route?.kind === "agentMessage" && route.messageId === id;
  };

  const awaitTurn = (
    watcher: ReturnType<typeof watchThread>,
    sent: SendTurnResult,
    prompt: string,
    sentAt: string,
    waitMs: number,
    messageId: string | undefined,
  ) =>
    Effect.callback<WaitOutcome>((resume) => {
      let turnId: TurnId | null = sent.kind === "queued" ? null : sent.turn.id;
      let queuedId = sent.kind === "queued" ? sent.queuedTurn.id : null;
      let done = false;
      const finish = (outcome: WaitOutcome) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resume(Effect.succeed(outcome));
      };
      const timer = setTimeout(() => finish({ kind: "timeout", turnId }), waitMs);

      watcher.listen((event) => {
        if (event.kind === "queue.updated") {
          if (messageId && turnId) {
            const retry = retryQueueId(turnId);
            if (event.queuedTurns.some((item) => item.id === retry)) {
              queuedId = retry;
              turnId = null;
            }
          }
          if (
            queuedId &&
            db
              .query("SELECT 1 FROM queued_turns WHERE thread_id=? AND id=? AND status='canceled'")
              .get(event.threadId, queuedId)
          )
            finish({ kind: "cancelled" });
          return;
        }
        if (event.kind === "thread.upserted") {
          const { status } = event.thread;
          if (turnId !== null && status.kind === "needs-input" && !status.turnEnded)
            finish({ kind: "waiting", turnId });
          return;
        }
        const { turn } = event;
        if (
          turnId === null &&
          (messageId
            ? turn.status === "running" && matchesMessage(turn, messageId)
            : turn.userMessage === prompt && turn.startedAt >= sentAt)
        ) {
          turnId = turn.id;
          queuedId = null;
        }
        if (turn.id === turnId && turn.status !== "running") finish({ kind: "settled", turn });
      });

      return Effect.sync(() => {
        done = true;
        clearTimeout(timer);
      });
    });

  const describeOutcome = (outcome: WaitOutcome, messageId?: string) => {
    switch (outcome.kind) {
      case "cancelled":
        return { status: "cancelled" as const };
      case "settled": {
        const reply = turnReply(
          outcome.turn,
          messageId
            ? readMessageReply(db, outcome.turn.id, messageId)
            : readTurnFinalReport(db, outcome.turn.id),
        );
        return {
          status: outcome.turn.status,
          turnId: outcome.turn.id,
          reply: clipText(reply, REPLY_LIMIT),
          ...(outcome.turn.error === undefined ? {} : { error: outcome.turn.error }),
        };
      }
      case "waiting":
        return {
          status: "waiting_for_input" as const,
          turnId: outcome.turnId,
          hint: "The agent is waiting for an approval or an answer in Scuttle. Check back with scuttle_head_read.",
        };
      case "timeout":
        return {
          status: "still_running" as const,
          ...(outcome.turnId === null ? {} : { turnId: outcome.turnId }),
          hint: "The agent has not replied yet. Check back with scuttle_head_read.",
        };
    }
  };

  const messageBot = Effect.fn("BotMessaging.messageBot")(function* (input: MessageBotInput) {
    const agent = yield* resolveBot(input.bot);
    const threadId = agent.primaryThreadId;
    const prompt = externalPrompt(input.message.trim(), input.from?.trim());
    const replyTo = input.replyTo ?? input.sender?.threadId;
    const routing = !replyTo
      ? undefined
      : {
          kind: "agentMessage" as const,
          messageId: crypto.randomUUID(),
          replyTo,
          sender: input.sender ?? null,
        };
    const waitMs = input.waitMs;
    const sentAt = new Date().toISOString();

    return yield* Effect.acquireUseRelease(
      Effect.sync(() => watchThread(threadId)),
      (watcher) =>
        Effect.gen(function* () {
          const sent = yield* threads
            .dispatchTurn(
              threadId,
              { prompt, mode: routing ? "steer" : "queue" },
              { origin: "agent", ...(routing ? { routing } : {}) },
            )
            .pipe(
              Effect.mapError((error) => fail(`${agent.name} did not take it: ${error.message}`)),
            );
          const delivered = {
            delivered: true,
            delivery: sent.kind,
            ...(routing ? { messageId: routing.messageId } : {}),
            bot: { id: agent.id, name: agent.name, primaryThreadId: threadId },
          };
          if (sent.kind === "queued" && sent.queuedTurn.id.startsWith("after-move:"))
            return {
              ...delivered,
              status: "queued" as const,
              hint: "A move is pending. This message will follow the queue. Replies cannot return across machines.",
            };
          if (waitMs === undefined) return delivered;

          const outcome = yield* awaitTurn(
            watcher,
            sent,
            prompt,
            sentAt,
            waitMs,
            routing?.messageId,
          );
          return { ...delivered, ...describeOutcome(outcome, routing?.messageId) };
        }),
      (watcher) => Effect.sync(watcher.unsubscribe),
    );
  });

  return { listBots, readBot, messageBot };
});

export type BotMessaging = Effect.Success<typeof makeBotMessaging>;
