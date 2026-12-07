import {
  TELEMETRY_MAX_EVENTS,
  type TelemetryEvent,
  type ServerPushEvent,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as ServerConfig from "../config.ts";
import type { CloudFetch } from "./cloudClient.ts";
import { CloudStateStore } from "./cloudStateStore.ts";
import {
  appStartedEvent,
  osPlatformOf,
  type TelemetryContext,
  turnCompletedEvent,
} from "./telemetryEvents.ts";
import * as EventBus from "../services/EventBus.ts";

const QUEUE_CAP = 500;
const FLUSH_AT = 50;
const FLUSH_INTERVAL = Duration.seconds(60);
const SEEN_TURNS_CAP = 1_000;
const REQUEST_TIMEOUT_MS = 10_000;

export interface TelemetryServiceOptions {
  /** Delivery is off unless an entrypoint opts in, so tests and tools never reach the cloud. */
  readonly enabled?: boolean;
  readonly fetch?: CloudFetch | undefined;
  readonly now?: () => Date;
}

export class TelemetryService extends Context.Service<
  TelemetryService,
  {
    readonly flushNow: () => Effect.Effect<void>;
    readonly queuedCount: () => Effect.Effect<number>;
  }
>()("scuttle/server/TelemetryService") {}

export const layer = (options: TelemetryServiceOptions = {}) =>
  Layer.effect(
    TelemetryService,
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const store = yield* CloudStateStore;
      const eventBus = yield* EventBus.EventBus;
      const fetchFn = options.fetch ?? ((input, init) => fetch(input, init));
      const now = options.now ?? (() => new Date());
      const osPlatform = osPlatformOf(process.platform);
      const seenTurns = new Set<string>();
      let queue: TelemetryEvent[] = [];
      let flushing = false;
      let stopped = false;

      const isEnabled = () =>
        !stopped && config.cloud.telemetryBlockedBy === null && store.get().telemetry.enabled;

      const currentContext = (): TelemetryContext => {
        const at = now();

        const { session } = store.get();
        const accountHash =
          session !== undefined && session.issuer === config.cloud.url ? session.accountHash : null;

        return {
          installId: store.installIdAt(at),
          accountHash,
          appVersion: config.version,
          osPlatform,
          isDesktop: config.cloud.isDesktop,
          now: at,
        };
      };

      const flush = async (): Promise<void> => {
        if (flushing || queue.length === 0) return;
        if (!isEnabled()) {
          queue = [];
          return;
        }
        flushing = true;
        const events = queue.slice(0, TELEMETRY_MAX_EVENTS);
        queue = queue.slice(events.length);
        try {
          const baseUrl = config.cloud.url;
          await fetchFn(`${baseUrl}/v1/telemetry/events`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ events }),
            credentials: "omit",
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          });
        } catch {
          // Telemetry is best effort; a failed batch is dropped without a trace.
        } finally {
          flushing = false;
        }
      };

      const enqueue = (event: TelemetryEvent | null) => {
        if (event === null || !isEnabled()) return;
        queue.push(event);
        if (queue.length > QUEUE_CAP) queue = queue.slice(queue.length - QUEUE_CAP);
        if (queue.length >= FLUSH_AT) void flush();
      };

      const onEvent = (event: ServerPushEvent) => {
        if (event.kind !== "turn.upserted" || event.turn.status !== "completed") return;
        if (seenTurns.has(event.turn.id) || !isEnabled()) return;
        seenTurns.add(event.turn.id);
        if (seenTurns.size > SEEN_TURNS_CAP) {
          const oldest = seenTurns.values().next();
          if (!oldest.done) seenTurns.delete(oldest.value);
        }
        enqueue(turnCompletedEvent(event.turn, currentContext()));
      };

      if (options.enabled === true) {
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const unsubscribeBus = eventBus.subscribe(onEvent);
            const unsubscribeStore = store.subscribe(() => {
              if (!isEnabled()) queue = [];
            });
            return () => {
              unsubscribeBus();
              unsubscribeStore();
            };
          }),
          (unsubscribe) =>
            Effect.sync(() => {
              stopped = true;
              queue = [];
              unsubscribe();
            }),
        );
        if (isEnabled()) enqueue(appStartedEvent(currentContext()));
        yield* Effect.promise(flush).pipe(
          Effect.repeat(Schedule.spaced(FLUSH_INTERVAL)),
          Effect.delay(FLUSH_INTERVAL),
          Effect.forkScoped,
        );
      }

      return TelemetryService.of({
        flushNow: () => Effect.promise(flush),
        queuedCount: () => Effect.sync(() => queue.length),
      });
    }),
  );
