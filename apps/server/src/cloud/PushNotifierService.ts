import type { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { join } from "node:path";
import {
  type PushNotificationCategory,
  SendPushNotifyRequest,
  type ServerPushEvent,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import { ServerConfig } from "../config.ts";
import { SqliteDatabase } from "../persistence/Sqlite.ts";
import { EventBus } from "../services/EventBus.ts";
import { hasOpenQuestion } from "../services/openQuestions.ts";
import { type CloudFetch, makeCloudClient } from "./cloudClient.ts";
import { makeCloudSession } from "./cloudSession.ts";
import { CloudStateStore } from "./cloudStateStore.ts";
import { normalizeCloudUrl } from "./cloudUrl.ts";
import { readMachineCreds } from "./machineCreds.ts";

export interface PushNotifierOptions {
  readonly enabled?: boolean;
  readonly credsPath?: string | null;
  readonly fetch?: CloudFetch | undefined;
  readonly now?: (() => Date) | undefined;
}

export class PushNotifierService extends Context.Service<
  PushNotifierService,
  {
    readonly enabled: boolean;
  }
>()("scuttle/server/PushNotifierService") {}

const makeNotification = (db: Database) => {
  const waiting = new Set<string>();
  const announced = new Map<string, string>();
  const lookup = db.query<{ title: string; agent_id: string | null; is_worker: number }, [string]>(
    "SELECT t.title, a.id AS agent_id, EXISTS (SELECT 1 FROM agent_delegations WHERE child_thread_id = t.id) AS is_worker FROM threads t LEFT JOIN agents a ON a.primary_thread_id=t.id WHERE t.id=?",
  );

  const message = (
    category: PushNotificationCategory,
    threadId: string,
    id: string,
    title: (name: string) => string,
    body: string,
    agentId?: string,
  ): SendPushNotifyRequest | null => {
    const thread = lookup.get(threadId);
    if (category === "check_in" && !thread?.agent_id) return null;
    if (
      thread?.is_worker === 1 &&
      (category === "turn_completed" || category === "turn_failed" || category === "needs_input")
    ) {
      return null;
    }

    const collapseId = createHash("sha256")
      .update(JSON.stringify([category, threadId, id]))
      .digest("hex");

    return {
      category,
      threadId,
      collapseId,
      agentId: agentId ?? thread?.agent_id ?? null,
      title: title(thread?.title || "Scuttle").slice(0, 140),
      body: body.slice(0, 400),
    };
  };

  return (event: ServerPushEvent) => {
    switch (event.kind) {
      case "approval.updated": {
        const a = event.approval;
        if (a.status !== "pending") return null;

        if (a.kind === "question") {
          return message(
            "question",
            a.threadId,
            a.id,
            (name) => `${name} has a question`,
            a.title || a.description || "",
          );
        }

        return message(
          "approval",
          a.threadId,
          a.id,
          (name) => `Approval needed: ${name}`,
          a.title || a.command || "",
        );
      }
      case "agent.delegation.question.upserted": {
        const q = event.question;
        if (q.status !== "pending") return null;

        return message(
          "question",
          q.parentThreadId,
          q.id,
          (name) => `${name} has a question`,
          q.question,
          q.agentId,
        );
      }
      case "thread.deleted":
        waiting.delete(event.threadId);
        announced.delete(event.threadId);
        return null;
      case "thread.upserted": {
        const { id, status } = event.thread;
        if (status.kind !== "needs-input") {
          waiting.delete(id);
          return null;
        }
        if (waiting.has(id)) return null;
        waiting.add(id);
        // Another turn can run while a question stays open. Its end is no news about the question.
        if (announced.get(id) === status.approvalId) return null;
        announced.set(id, status.approvalId);

        return message(
          "needs_input",
          id,
          status.approvalId,
          () => `${event.thread.title} needs input`,
          "Open the thread to respond.",
        );
      }
      case "turn.upserted": {
        const { status, origin, id, threadId, error, assistantMessage } = event.turn;
        if (status === "failed")
          return message(
            "turn_failed",
            threadId,
            id,
            (name) => `Turn failed: ${name}`,
            error ?? "",
          );
        if (status !== "completed") return null;
        if (origin === "checkin")
          return message("check_in", threadId, id, (name) => `Check-in: ${name}`, assistantMessage);
        if (origin !== undefined && origin !== "user") return null;
        if (hasOpenQuestion(db, threadId)) return null;

        return message(
          "turn_completed",
          threadId,
          id,
          (name) => `Turn completed: ${name}`,
          assistantMessage,
        );
      }
      default:
        return null;
    }
  };
};

export const layer = (options: PushNotifierOptions = {}) =>
  Layer.effect(
    PushNotifierService,
    Effect.gen(function* () {
      if (!options.enabled) return PushNotifierService.of({ enabled: false });

      const config = yield* ServerConfig;
      const { db } = yield* SqliteDatabase;
      const bus = yield* EventBus;
      const session = makeCloudSession(yield* CloudStateStore, () => config.cloud.url);
      const path = options.credsPath ?? join(config.dataDir, "cloud.json");
      const client = makeCloudClient(options.fetch ?? fetch);
      const notification = makeNotification(db);
      const recent = new Map<string, number>();
      const queue = yield* Queue.dropping<{ token: string; body: SendPushNotifyRequest }>(128);

      const subscribe = () =>
        bus.subscribe((event) => {
          const item = notification(event);
          if (!item) return;

          const now = options.now?.().getTime() ?? Date.now();
          for (const [id, at] of recent) if (now - at >= 10_000) recent.delete(id);
          if (!item.collapseId || recent.has(item.collapseId)) return;

          const creds = readMachineCreds(path);
          const machine =
            creds && normalizeCloudUrl(creds.server) === config.cloud.url ? creds : null;
          const token = machine?.machineToken ?? session.activeSession()?.token;
          const body = { ...item, environmentId: machine?.environmentId ?? null };
          if (!token || !Schema.is(SendPushNotifyRequest)(body)) return;

          if (Queue.offerUnsafe(queue, { token, body })) recent.set(item.collapseId, now);
        });

      yield* Effect.acquireRelease(Effect.sync(subscribe), (unsubscribe) =>
        Effect.sync(unsubscribe),
      );

      const deliver = Effect.gen(function* () {
        const { token, body } = yield* Queue.take(queue);
        yield* client
          .requestEmpty({
            baseUrl: config.cloud.url,
            method: "POST",
            path: "/v1/push/notify",
            token,
            body,
          })
          .pipe(Effect.ignore);
      });
      yield* deliver.pipe(Effect.forever, Effect.forkScoped);

      return PushNotifierService.of({ enabled: true });
    }),
  );
