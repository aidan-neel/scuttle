import type { Database } from "bun:sqlite";
import {
  type AppStartedEvent,
  type TelemetryBatch,
  type TelemetryBatchResponse,
  type TurnCompletedEvent,
  telemetryModelLabel,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Clock } from "../clock.ts";
import { CloudDatabase, tryDb } from "../db/CloudDatabase.ts";
import type { DatabaseError } from "../errors.ts";
import { RateLimiter } from "../RateLimiter.ts";
import { sha256Hex } from "../tokens.ts";

/** Upper bounds, in ms, of the turn duration histogram; the last bucket is `+Inf`. */
export const DURATION_BUCKETS_MS = [
  1000, 5000, 15000, 30000, 60000, 120000, 300000, 600000, 1800000,
] as const;

/** Distinct label sets kept per metric; anything past the cap is folded into `other`. */
const MAX_SERIES = 500;

const OTHER = "other";

const DAY_MS = 24 * 60 * 60_000;

/** Older install and account hashes can no longer count as active in any window. */
const INSTALL_RETENTION_MS = 31 * DAY_MS;

export const bucketIndex = (durationMs: number): number => {
  const index = DURATION_BUCKETS_MS.findIndex((bound) => durationMs <= bound);

  return index === -1 ? DURATION_BUCKETS_MS.length : index;
};

export class TelemetryService extends Context.Service<
  TelemetryService,
  {
    /** `clientIp` only caps how many new installs one address can register; it is never stored. */
    readonly ingest: (
      batch: TelemetryBatch,
      clientIp: string,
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
  const modelLabel = telemetryModelLabel(event.model);
  const known = seriesExists(db, "telemetry_turns", "provider = ? AND model = ?", [
    event.provider,
    modelLabel,
  ]);
  const capped = !known && seriesCount(db, "telemetry_turns") >= MAX_SERIES;
  const provider = capped ? OTHER : event.provider;
  const model = capped ? OTHER : modelLabel;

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

const knownInstalls = (db: Database, hashes: ReadonlyArray<string>): ReadonlySet<string> => {
  const placeholders = hashes.map(() => "?").join(", ");
  const rows = db
    .query<{ install_hash: string }, Array<string>>(
      `SELECT install_hash FROM telemetry_installs WHERE install_hash IN (${placeholders})`,
    )
    .all(...hashes);

  return new Set(rows.map((row) => row.install_hash));
};

const knownAccounts = (db: Database, hashes: ReadonlyArray<string>): ReadonlySet<string> => {
  const placeholders = hashes.map(() => "?").join(", ");
  const rows = db
    .query<{ account_hash: string }, Array<string>>(
      `SELECT account_hash FROM telemetry_accounts WHERE account_hash IN (${placeholders})`,
    )
    .all(...hashes);

  return new Set(rows.map((row) => row.account_hash));
};

export const layer = Layer.effect(
  TelemetryService,
  Effect.gen(function* () {
    const { db } = yield* CloudDatabase;
    const clock = yield* Clock;
    const limiter = yield* RateLimiter;

    /** New install hashes from one address are capped so it can't inflate active installs. */
    const admittedInstalls = Effect.fn("TelemetryService.admittedInstalls")(function* (
      hashes: ReadonlyArray<string>,
      clientIp: string,
    ) {
      const known = yield* tryDb("findInstalls", () => knownInstalls(db, hashes));
      const admitted = new Set(known);
      for (const hash of hashes) {
        if (known.has(hash)) continue;
        if (yield* limiter.take("newInstalls", `ip:${clientIp}`)) admitted.add(hash);
      }

      return admitted;
    });

    /** New account hashes from one address are capped the same way, so one sender can't inflate active accounts. */
    const admittedAccounts = Effect.fn("TelemetryService.admittedAccounts")(function* (
      hashes: ReadonlyArray<string>,
      clientIp: string,
    ) {
      if (hashes.length === 0) return new Set<string>();
      const known = yield* tryDb("findAccounts", () => knownAccounts(db, hashes));
      const admitted = new Set(known);
      for (const hash of hashes) {
        if (known.has(hash)) continue;
        if (yield* limiter.take("newAccounts", `ip:${clientIp}`)) admitted.add(hash);
      }

      return admitted;
    });

    const ingest = Effect.fn("TelemetryService.ingest")(function* (
      batch: TelemetryBatch,
      clientIp: string,
    ) {
      const now = clock.now();
      const hashes = [...new Set(batch.events.map((event) => sha256Hex(event.installId)))];
      const admitted = yield* admittedInstalls(hashes, clientIp);
      const accountHashes = [...new Set(batch.events.flatMap((event) => event.accountHash ?? []))];
      const admittedAccountHashes = yield* admittedAccounts(accountHashes, clientIp);
      yield* tryDb("ingestTelemetry", () =>
        db
          .transaction(() => {
            const touchInstall = db.query(
              `INSERT INTO telemetry_installs (install_hash, last_seen_at) VALUES (?, ?)
               ON CONFLICT (install_hash) DO UPDATE SET last_seen_at = excluded.last_seen_at`,
            );
            for (const hash of admitted) touchInstall.run(hash, now);
            const touchAccount = db.query(
              `INSERT INTO telemetry_accounts (account_hash, last_seen_at) VALUES (?, ?)
               ON CONFLICT (account_hash) DO UPDATE SET last_seen_at = excluded.last_seen_at`,
            );
            for (const hash of admittedAccountHashes) touchAccount.run(hash, now);
            for (const event of batch.events) {
              if (event.eventType === "turn_completed") recordTurn(db, event);
              else recordAppStart(db, event);
            }
            db.query("DELETE FROM telemetry_installs WHERE last_seen_at < ?").run(
              now - INSTALL_RETENTION_MS,
            );
            db.query("DELETE FROM telemetry_accounts WHERE last_seen_at < ?").run(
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
