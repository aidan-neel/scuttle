import {
  type PutSettingsRequest,
  type SettingsSnapshot,
  SyncedSettings,
  strictParseOptions,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Clock } from "../clock.ts";
import { CloudDatabase, tryDb } from "../db/CloudDatabase.ts";
import { iso } from "../db/accounts.ts";
import { type DatabaseError, SettingsConflictError } from "../errors.ts";

export class SettingsService extends Context.Service<
  SettingsService,
  {
    readonly get: (userId: string) => Effect.Effect<SettingsSnapshot, DatabaseError>;
    readonly put: (
      userId: string,
      request: PutSettingsRequest,
    ) => Effect.Effect<SettingsSnapshot, SettingsConflictError | DatabaseError>;
  }
>()("scuttle/cloud/SettingsService") {}

interface SettingsRow {
  readonly version: number;
  readonly json: string;
  readonly updated_at: number;
}

const EMPTY: SettingsSnapshot = { version: 0, settings: {}, updatedAt: null };

const StoredSettings = Schema.fromJsonString(SyncedSettings);

const decodeStored = Schema.decodeUnknownSync(StoredSettings);

const toSnapshot = (row: SettingsRow | null): SettingsSnapshot =>
  row === null
    ? EMPTY
    : {
        version: row.version,
        settings: decodeStored(row.json, strictParseOptions),
        updatedAt: iso(row.updated_at),
      };

type PutOutcome =
  | { readonly kind: "saved"; readonly snapshot: SettingsSnapshot }
  | { readonly kind: "conflict"; readonly current: SettingsSnapshot };

export const layer = Layer.effect(
  SettingsService,
  Effect.gen(function* () {
    const { db } = yield* CloudDatabase;
    const clock = yield* Clock;
    const read = (userId: string) =>
      db
        .query<SettingsRow, [string]>(
          "SELECT version, json, updated_at FROM settings WHERE user_id = ?",
        )
        .get(userId);

    const get = Effect.fn("SettingsService.get")(function* (userId: string) {
      return yield* tryDb("getSettings", () => toSnapshot(read(userId)));
    });

    const put = Effect.fn("SettingsService.put")(function* (
      userId: string,
      request: PutSettingsRequest,
    ) {
      const outcome = yield* tryDb("putSettings", () =>
        db
          .transaction((): PutOutcome => {
            const current = toSnapshot(read(userId));
            if (current.version !== request.baseVersion) return { kind: "conflict", current };

            const now = clock.now();
            const version = current.version + 1;
            db.query(
              `INSERT INTO settings (user_id, version, json, updated_at) VALUES (?, ?, ?, ?)
               ON CONFLICT (user_id) DO UPDATE SET
                 version = excluded.version, json = excluded.json, updated_at = excluded.updated_at`,
            ).run(userId, version, JSON.stringify(request.settings), now);

            return {
              kind: "saved",
              snapshot: { version, settings: request.settings, updatedAt: iso(now) },
            };
          })
          .immediate(),
      );
      if (outcome.kind === "conflict") {
        return yield* new SettingsConflictError({
          message: `Settings changed on another device (now version ${outcome.current.version}). Merge with the current settings and retry.`,
          current: outcome.current,
        });
      }

      return outcome.snapshot;
    });

    return SettingsService.of({ get, put });
  }),
);
