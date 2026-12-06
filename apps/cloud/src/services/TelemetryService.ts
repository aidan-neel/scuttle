import type { Database } from "bun:sqlite";
import type {
  AppStartedEvent,
  TelemetryBatch,
  TelemetryBatchResponse,
  TurnCompletedEvent,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Clock } from "../clock.ts";
import { CloudDatabase, tryDb } from "../db/CloudDatabase.ts";
import type { DatabaseError } from "../errors.ts";
import { sha256Hex } from "../tokens.ts";

/** Upper bounds, in ms, of the turn duration histogram; the last bucket is `+Inf`. */
export const DURATION_BUCKETS_MS = [
  1000, 5000, 15000, 30000, 60000, 120000, 300000, 600000, 1800000,
] as const;

/** Distinct label sets kept per metric; anything past the cap is folded into `other`. */
const MAX_SERIES = 500;

const OTHER = "other";

const DAY_MS = 24 * 60 * 60_000;

/** Install ids rotate every 30 days, so older hashes can no longer count as active. */
const INSTALL_RETENTION_MS = 31 * DAY_MS;

export const bucketIndex = (durationMs: number): number => {
  const index = DURATION_BUCKETS_MS.findIndex((bound) => durationMs <= bound);

  return index === -1 ? DURATION_BUCKETS_MS.length : index;
};

export class TelemetryService extends Context.Service<
  TelemetryService,
  {
    readonly ingest: (
      batch: TelemetryBatch,
    ) => Effect.Effect<TelemetryBatchResponse, DatabaseError>;
  }
>()("scuttle/cloud/TelemetryService") {}

const seriesExists = (
  db: Database,
  table: string,
  where: string,
  params: ReadonlyArray<string | number>,
) => db.query(`SELECT 1 FROM ${table} WHERE ${where}`).get(...params) !== null;

const seriesCount = (db: Database, table: string): number =>
  db.query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n ?? 0;

const recordTurn = (db: Database, event: TurnCompletedEvent) => {
  const known = seriesExists(db, "telemetry_turns", "provider = ? AND model = ?", [
    event.provider,
    event.model,
  ]);
  const capped = !known && seriesCount(db, "telemetry_turns") >= MAX_SERIES;
  const provider = capped ? OTHER : event.provider;
  const model = capped ? OTHER : event.model;

  db.query(
    `INSERT INTO telemetry_turns (provider, model, turns, input_tokens, output_tokens,
       cache_read_tokens, cache_write_tokens, cost_usd, duration_sum_ms)
     VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (provider, model) DO UPDATE SET
       turns = turns + 1,
       input_tokens = input_tokens + excluded.input_tokens,
       output_tokens = output_tokens + excluded.output_tokens,
       cache_read_tokens = cache_read_tokens + excluded.cache_read_tokens,
       cache_write_tokens = cache_write_tokens + excluded.cache_write_tokens,
       cost_usd = cost_usd + excluded.cost_usd,
       duration_sum_ms = duration_sum_ms + excluded.duration_sum_ms`,
  ).run(
    provider,
    model,
    event.inputTokens,
    event.outputTokens,
    event.cacheReadTokens,
    event.cacheWriteTokens,
    event.costUsd ?? 0,
    event.durationMs,
  );
  db.query(
    `INSERT INTO telemetry_turn_buckets (provider, model, bucket, count) VALUES (?, ?, ?, 1)
     ON CONFLICT (provider, model, bucket) DO UPDATE SET count = count + 1`,
  ).run(provider, model, bucketIndex(event.durationMs));
};

const recordAppStart = (db: Database, event: AppStartedEvent) => {
  const isDesktop = event.isDesktop ? 1 : 0;
  const known = seriesExists(
    db,
    "telemetry_app_starts",
    "os_platform = ? AND is_desktop = ? AND app_version = ?",
    [event.osPlatform, isDesktop, event.appVersion],
  );
  const capped = !known && seriesCount(db, "telemetry_app_starts") >= MAX_SERIES;

  db.query(
    `INSERT INTO telemetry_app_starts (os_platform, is_desktop, app_version, count) VALUES (?, ?, ?, 1)
     ON CONFLICT (os_platform, is_desktop, app_version) DO UPDATE SET count = count + 1`,
  ).run(event.osPlatform, isDesktop, capped ? OTHER : event.appVersion);
};

export const layer = Layer.effect(
  TelemetryService,
  Effect.gen(function* () {
    const { db } = yield* CloudDatabase;
    const clock = yield* Clock;

    const ingest = Effect.fn("TelemetryService.ingest")(function* (batch: TelemetryBatch) {
      const now = clock.now();
      yield* tryDb("ingestTelemetry", () =>
        db
          .transaction(() => {
            const touchInstall = db.query(
              `INSERT INTO telemetry_installs (install_hash, last_seen_at) VALUES (?, ?)
               ON CONFLICT (install_hash) DO UPDATE SET last_seen_at = excluded.last_seen_at`,
            );
            for (const event of batch.events) {
              touchInstall.run(sha256Hex(event.installId), now);
              if (event.eventType === "turn_completed") recordTurn(db, event);
              else recordAppStart(db, event);
            }
            db.query("DELETE FROM telemetry_installs WHERE last_seen_at < ?").run(
              now - INSTALL_RETENTION_MS,
            );
          })
          .immediate(),
      );

      return { accepted: batch.events.length };
    });

    return TelemetryService.of({ ingest });
  }),
);
