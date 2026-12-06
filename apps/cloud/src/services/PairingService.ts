import {
  type MachineInfo,
  type OsPlatform,
  type PairApproveRequest,
  type PairApproveResponse,
  type PairPollResponse,
  type PairStartResponse,
  type PairingCode,
  EnvironmentId,
  normalizePairingCode,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Clock } from "../clock.ts";
import { CloudConfig } from "../config.ts";
import { CloudDatabase, tryDb } from "../db/CloudDatabase.ts";
import { findUser, iso } from "../db/accounts.ts";
import { toLinkedEnvironment } from "../db/environments.ts";
import { type DatabaseError, NotFound, type RateLimited } from "../errors.ts";
import { RateLimiter, guardFailedApprovals } from "../RateLimiter.ts";
import { newId, newToken, sha256Hex } from "../tokens.ts";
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

const unknownPollSecret = new NotFound({
  message: "That pairing was not found. Run `scuttle pair` again.",
});

const noPendingPairing = new NotFound({
  message: "No pending pairing matches that code. Codes work once and expire after 10 minutes.",
});

/** What the approve page shows so the user can tell which machine they are linking. */
export interface PendingMachine {
  readonly name: string;
  readonly hostname: string;
  readonly os: OsPlatform;
  readonly arch: string;
}

export class PairingService extends Context.Service<
  PairingService,
  {
    readonly start: (machine: MachineInfo) => Effect.Effect<PairStartResponse, DatabaseError>;
    readonly poll: (
      pollSecret: string,
    ) => Effect.Effect<PairPollResponse, NotFound | DatabaseError>;
    readonly approve: (
      caller: ApproveCaller,
      request: PairApproveRequest,
    ) => Effect.Effect<PairApproveResponse, NotFound | RateLimited | DatabaseError>;
    /** A miss counts against the same wrong-code limit as `approve`, so it can't probe codes. */
    readonly describePending: (
      caller: ApproveCaller,
      code: PairingCode,
    ) => Effect.Effect<PendingMachine, NotFound | RateLimited | DatabaseError>;
  }
>()("scuttle/cloud/PairingService") {}

interface ApprovedMachine {
  readonly machine_name: string;
  readonly hostname: string;
  readonly os: OsPlatform;
  readonly arch: string;
  readonly scuttle_version: string;
  readonly name_override: string | null;
  readonly environment_id: string | null;
  readonly approved_at: number | null;
}

interface PairingRow extends ApprovedMachine {
  readonly code: string;
  readonly status: FlowStatus;
  readonly user_id: string | null;
  readonly expires_at: number;
}

const MACHINE_COLUMNS =
  "machine_name, hostname, os, arch, scuttle_version, name_override, environment_id, approved_at";

export const layer = Layer.effect(
  PairingService,
  Effect.gen(function* () {
    const { db } = yield* CloudDatabase;
    const { publicUrl } = yield* CloudConfig;
    const clock = yield* Clock;
    const limiter = yield* RateLimiter;

    const start = Effect.fn("PairingService.start")(function* (machine: MachineInfo) {
      const now = clock.now();
      const expiresAt = now + CODE_TTL_MS;
      const pollSecret = newToken("pollSecret");
      const code = yield* tryDb("startPairing", () => {
        db.query("DELETE FROM pairings WHERE expires_at < ?").run(now - STALE_AFTER_MS);

        return insertWithFreshCode((candidate) => {
          db.query(
            `INSERT INTO pairings (code, poll_secret_hash, machine_name, hostname, os, arch,
               scuttle_version, status, expires_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
          ).run(
            candidate,
            sha256Hex(pollSecret),
            machine.name,
            machine.hostname,
            machine.os,
            machine.arch,
            machine.scuttleVersion,
            expiresAt,
            now,
          );

          return candidate;
        });
      });

      return {
        code,
        pollSecret,
        approveUrl: `${publicUrl}/pair?code=${code}`,
        expiresAt: iso(expiresAt),
        intervalSeconds: POLL_INTERVAL_SECONDS,
      } satisfies PairStartResponse;
    });

    /** Mints the machine token and creates the environment in the poll that consumes the pairing. */
    const redeem = (pollSecretHash: string, now: number): PairPollResponse | null => {
      const row = db
        .query<PairingRow, [string]>(
          `SELECT code, status, user_id, expires_at, ${MACHINE_COLUMNS}
           FROM pairings WHERE poll_secret_hash = ?`,
        )
        .get(pollSecretHash);
      if (row === null) return null;

      const status = effectiveStatus(row.status, row.expires_at, now);
      if (status !== row.status) {
        db.query("UPDATE pairings SET status = ? WHERE code = ?").run(status, row.code);
      }
      if (status === "pending") return { status, intervalSeconds: POLL_INTERVAL_SECONDS };

      const user = row.user_id === null ? null : findUser(db, row.user_id);
      if (status !== "approved" || user === null || row.environment_id === null) {
        return { status: "expired" };
      }
      const consumed = db
        .query("UPDATE pairings SET status = 'consumed' WHERE code = ? AND status = 'approved'")
        .run(row.code);
      if (consumed.changes !== 1) return { status: "expired" };

      const machineToken = newToken("machine");
      const name = row.name_override ?? row.machine_name;
      db.query(
        `INSERT INTO environments (id, user_id, name, hostname, os, arch, scuttle_version,
           local_server, machine_token_hash, last_seen_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'unknown', ?, NULL, ?)`,
      ).run(
        row.environment_id,
        user.id,
        name,
        row.hostname,
        row.os,
        row.arch,
        row.scuttle_version,
        sha256Hex(machineToken),
        row.approved_at ?? now,
      );

      return {
        status,
        environmentId: EnvironmentId.make(row.environment_id),
        environmentName: name,
        machineToken,
        accountLogin: user.login,
      };
    };

    const poll = Effect.fn("PairingService.poll")(function* (pollSecret: string) {
      const result = yield* tryDb("pollPairing", () =>
        db.transaction(() => redeem(sha256Hex(pollSecret), clock.now())).immediate(),
      );

      return result ?? (yield* unknownPollSecret);
    });

    const approveCode = (userId: string, request: PairApproveRequest) =>
      Effect.gen(function* () {
        const code = normalizePairingCode(request.code);
        if (code === null) return yield* noPendingPairing;
        const now = clock.now();
        const environmentId = newId("env");
        const machine = yield* tryDb("approvePairing", () =>
          db
            .query<
              ApprovedMachine,
              [string, string | null, string, number, number, string, number]
            >(
              `UPDATE pairings
               SET status = 'approved', user_id = ?, name_override = ?, environment_id = ?,
                 approved_at = ?, expires_at = MAX(expires_at, ?)
               WHERE code = ? AND status = 'pending' AND expires_at > ?
               RETURNING ${MACHINE_COLUMNS}`,
            )
            .get(
              userId,
              request.name ?? null,
              environmentId,
              now,
              now + APPROVAL_GRACE_MS,
              code,
              now,
            ),
        );
        if (machine === null) return yield* noPendingPairing;

        const environment = toLinkedEnvironment(
          {
            id: environmentId,
            name: machine.name_override ?? machine.machine_name,
            hostname: machine.hostname,
            os: machine.os,
            arch: machine.arch,
            scuttle_version: machine.scuttle_version,
            local_server: "unknown",
            last_seen_at: null,
            created_at: now,
          },
          now,
        );

        return { environment };
      });

    const approve = Effect.fn("PairingService.approve")(function* (
      caller: ApproveCaller,
      request: PairApproveRequest,
    ) {
      return yield* guardFailedApprovals(
        limiter,
        [`user:${caller.user.id}`, `ip:${caller.clientIp}`],
        approveCode(caller.user.id, request),
      );
    });

    const findPending = (code: PairingCode) =>
      Effect.gen(function* () {
        const machine = yield* tryDb("describePairing", () =>
          db
            .query<PendingMachine, [string, number]>(
              `SELECT machine_name AS name, hostname, os, arch FROM pairings
               WHERE code = ? AND status = 'pending' AND expires_at > ?`,
            )
            .get(code, clock.now()),
        );

        return machine ?? (yield* noPendingPairing);
      });

    const describePending = Effect.fn("PairingService.describePending")(function* (
      caller: ApproveCaller,
      code: PairingCode,
    ) {
      return yield* guardFailedApprovals(
        limiter,
        [`user:${caller.user.id}`, `ip:${caller.clientIp}`],
        findPending(code),
      );
    });

    return PairingService.of({ start, poll, approve, describePending });
  }),
);
