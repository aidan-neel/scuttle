import {
  type CloudUser,
  type EnvironmentList,
  EnvironmentId,
  type HeartbeatRequest,
  type HeartbeatResponse,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Clock } from "../clock.ts";
import { CloudDatabase, tryDb } from "../db/CloudDatabase.ts";
import {
  ENVIRONMENT_COLUMNS,
  type EnvironmentRow,
  toLinkedEnvironment,
} from "../db/environments.ts";
import { type DatabaseError, NotFound, Unauthorized } from "../errors.ts";
import { isTokenOf, sha256Hex } from "../tokens.ts";

const NEXT_HEARTBEAT_SECONDS = 30;

/** Who is acting on an environment: its owner's session, or the machine holding its token. */
export type EnvironmentActor =
  | { readonly kind: "user"; readonly user: CloudUser }
  | { readonly kind: "machine"; readonly environmentId: string };

const invalidMachineToken = new Unauthorized({
  message:
    "Send this environment's machine token as the bearer token. Run `scuttle pair` again if it was revoked.",
});

const environmentNotFound = new NotFound({ message: "That environment was not found." });

export class EnvironmentService extends Context.Service<
  EnvironmentService,
  {
    /** Resolves a machine token to the id of the one environment it belongs to. */
    readonly authenticateMachine: (
      machineToken: string,
    ) => Effect.Effect<string, Unauthorized | DatabaseError>;
    readonly list: (userId: string) => Effect.Effect<EnvironmentList, DatabaseError>;
    readonly heartbeat: (
      ownEnvironmentId: string,
      environmentId: string,
      request: HeartbeatRequest,
    ) => Effect.Effect<HeartbeatResponse, NotFound | DatabaseError>;
    readonly remove: (
      actor: EnvironmentActor,
      environmentId: string,
    ) => Effect.Effect<void, NotFound | DatabaseError>;
  }
>()("scuttle/cloud/EnvironmentService") {}

export const layer = Layer.effect(
  EnvironmentService,
  Effect.gen(function* () {
    const { db } = yield* CloudDatabase;
    const clock = yield* Clock;

    const authenticateMachine = Effect.fn("EnvironmentService.authenticateMachine")(function* (
      machineToken: string,
    ) {
      if (!isTokenOf("machine", machineToken)) return yield* invalidMachineToken;
      const row = yield* tryDb("authenticateMachine", () =>
        db
          .query<{ id: string }, [string]>(
            "SELECT id FROM environments WHERE machine_token_hash = ?",
          )
          .get(sha256Hex(machineToken)),
      );

      return row?.id ?? (yield* invalidMachineToken);
    });

    const list = Effect.fn("EnvironmentService.list")(function* (userId: string) {
      const rows = yield* tryDb("listEnvironments", () =>
        db
          .query<EnvironmentRow, [string]>(
            `SELECT ${ENVIRONMENT_COLUMNS} FROM environments WHERE user_id = ? ORDER BY created_at, id`,
          )
          .all(userId),
      );
      const now = clock.now();

      return { environments: rows.map((row) => toLinkedEnvironment(row, now)) };
    });

    const heartbeat = Effect.fn("EnvironmentService.heartbeat")(function* (
      ownId: string,
      environmentId: string,
      request: HeartbeatRequest,
    ) {
      if (ownId !== environmentId) return yield* environmentNotFound;
      yield* tryDb("heartbeat", () =>
        db
          .query(
            `UPDATE environments SET last_seen_at = ?,
               scuttle_version = COALESCE(?, scuttle_version),
               local_server = COALESCE(?, local_server)
             WHERE id = ?`,
          )
          .run(clock.now(), request.scuttleVersion ?? null, request.localServer ?? null, ownId),
      );

      return {
        environmentId: EnvironmentId.make(ownId),
        status: "online",
        nextHeartbeatSeconds: NEXT_HEARTBEAT_SECONDS,
      } satisfies HeartbeatResponse;
    });

    const remove = Effect.fn("EnvironmentService.remove")(function* (
      actor: EnvironmentActor,
      environmentId: string,
    ) {
      if (actor.kind === "machine" && actor.environmentId !== environmentId) {
        return yield* environmentNotFound;
      }
      const ownerId = actor.kind === "user" ? actor.user.id : null;
      const deleted = yield* tryDb("removeEnvironment", () =>
        db
          .query("DELETE FROM environments WHERE id = ? AND (? IS NULL OR user_id = ?)")
          .run(environmentId, ownerId, ownerId),
      );
      if (deleted.changes !== 1) return yield* environmentNotFound;
    });

    return EnvironmentService.of({ authenticateMachine, list, heartbeat, remove });
  }),
);
