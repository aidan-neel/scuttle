import {
  type DevicePollResponse,
  type DeviceStartResponse,
  normalizePairingCode,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Clock } from "../clock.ts";
import { CloudConfig } from "../config.ts";
import { CloudDatabase, tryDb } from "../db/CloudDatabase.ts";
import { findUser, insertSession, iso, toCloudUser } from "../db/accounts.ts";
import { type DatabaseError, NotFound, type RateLimited } from "../errors.ts";
import { RateLimiter, guardFailedApprovals } from "../RateLimiter.ts";
import { newToken, sha256Hex } from "../tokens.ts";
import {
  APPROVAL_GRACE_MS,
  type ApproveCaller,
  CODE_TTL_MS,
  type FlowStatus,
  POLL_INTERVAL_SECONDS,
  STALE_AFTER_MS,
  effectiveStatus,
  insertWithFreshCode,
} from "./codeFlow.ts";

const unknownDeviceCode = new NotFound({
  message: "That device code was not found. Start sign-in again from Scuttle.",
});

const noPendingSignIn = new NotFound({
  message: "No pending sign-in matches that code. Codes work once and expire after 10 minutes.",
});

export class DeviceAuthService extends Context.Service<
  DeviceAuthService,
  {
    readonly start: () => Effect.Effect<DeviceStartResponse, DatabaseError>;
    readonly poll: (
      deviceCode: string,
    ) => Effect.Effect<DevicePollResponse, NotFound | DatabaseError>;
    readonly approve: (
      caller: ApproveCaller,
      userCode: string,
    ) => Effect.Effect<void, NotFound | RateLimited | DatabaseError>;
  }
>()("scuttle/cloud/DeviceAuthService") {}

interface DeviceRow {
  readonly status: FlowStatus;
  readonly user_id: string | null;
  readonly expires_at: number;
}

export const layer = Layer.effect(
  DeviceAuthService,
  Effect.gen(function* () {
    const { db } = yield* CloudDatabase;
    const { publicUrl } = yield* CloudConfig;
    const clock = yield* Clock;
    const limiter = yield* RateLimiter;

    const start = Effect.fn("DeviceAuthService.start")(function* () {
      const now = clock.now();
      const expiresAt = now + CODE_TTL_MS;
      const deviceCode = newToken("deviceCode");
      const userCode = yield* tryDb("startDeviceSignIn", () => {
        db.query("DELETE FROM device_codes WHERE expires_at < ?").run(now - STALE_AFTER_MS);

        return insertWithFreshCode((code) => {
          db.query(
            `INSERT INTO device_codes (device_code_hash, user_code, status, expires_at, created_at)
             VALUES (?, ?, 'pending', ?, ?)`,
          ).run(sha256Hex(deviceCode), code, expiresAt, now);

          return code;
        });
      });

      return {
        deviceCode,
        userCode,
        verificationUri: `${publicUrl}/device`,
        verificationUriComplete: `${publicUrl}/device?code=${userCode}`,
        expiresAt: iso(expiresAt),
        intervalSeconds: POLL_INTERVAL_SECONDS,
      } satisfies DeviceStartResponse;
    });

    const redeem = (deviceCodeHash: string, now: number): DevicePollResponse | null => {
      const row = db
        .query<DeviceRow, [string]>(
          "SELECT status, user_id, expires_at FROM device_codes WHERE device_code_hash = ?",
        )
        .get(deviceCodeHash);
      if (row === null) return null;

      const status = effectiveStatus(row.status, row.expires_at, now);
      if (status !== row.status) {
        db.query("UPDATE device_codes SET status = ? WHERE device_code_hash = ?").run(
          status,
          deviceCodeHash,
        );
      }
      if (status === "pending") return { status, intervalSeconds: POLL_INTERVAL_SECONDS };

      const user = row.user_id === null ? null : findUser(db, row.user_id);
      if (status !== "approved" || user === null) return { status: "expired" };

      const consumed = db
        .query(
          "UPDATE device_codes SET status = 'consumed' WHERE device_code_hash = ? AND status = 'approved'",
        )
        .run(deviceCodeHash);
      if (consumed.changes !== 1) return { status: "expired" };

      return { status, sessionToken: insertSession(db, user.id, now), user: toCloudUser(user) };
    };

    const poll = Effect.fn("DeviceAuthService.poll")(function* (deviceCode: string) {
      const result = yield* tryDb("pollDeviceSignIn", () =>
        db.transaction(() => redeem(sha256Hex(deviceCode), clock.now())).immediate(),
      );

      return result ?? (yield* unknownDeviceCode);
    });

    const approveCode = (userId: string, userCode: string) =>
      Effect.gen(function* () {
        const code = normalizePairingCode(userCode);
        if (code === null) return yield* noPendingSignIn;
        const now = clock.now();
        const changes = yield* tryDb("approveDeviceSignIn", () => {
          const result = db
            .query(
              `UPDATE device_codes
               SET status = 'approved', user_id = ?, expires_at = MAX(expires_at, ?)
               WHERE user_code = ? AND status = 'pending' AND expires_at > ?`,
            )
            .run(userId, now + APPROVAL_GRACE_MS, code, now);

          return result.changes;
        });
        if (changes !== 1) return yield* noPendingSignIn;
      });

    const approve = Effect.fn("DeviceAuthService.approve")(function* (
      caller: ApproveCaller,
      userCode: string,
    ) {
      yield* guardFailedApprovals(
        limiter,
        [`user:${caller.user.id}`, `ip:${caller.clientIp}`],
        approveCode(caller.user.id, userCode),
      );
    });

    return DeviceAuthService.of({ start, poll, approve });
  }),
);
