import {
  HeartbeatRequest,
  MachineInfo,
  PairApproveRequest,
  PairPollRequest,
  PutSettingsRequest,
  TELEMETRY_MAX_BODY_BYTES,
  TelemetryBatch,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { EnvironmentService } from "../services/EnvironmentService.ts";
import { MetricsService } from "../services/MetricsService.ts";
import { PairingService } from "../services/PairingService.ts";
import { SettingsService } from "../services/SettingsService.ts";
import { TelemetryService } from "../services/TelemetryService.ts";
import { authorizeMetrics, environmentActor, requireMachine, requireUser } from "./auth.ts";
import { readJson } from "./body.ts";
import { respond, respondEmpty, respondWith } from "./respond.ts";
import type { Route } from "./router.ts";

const environmentRoutes: ReadonlyArray<Route> = [
  {
    method: "GET",
    path: "/v1/environments",
    handle: (ctx) =>
      Effect.gen(function* () {
        const environments = yield* EnvironmentService;

        return yield* respond(
          requireUser(ctx).pipe(Effect.flatMap((user) => environments.list(user.id))),
        );
      }),
  },
  {
    method: "POST",
    path: "/v1/environments/pair/start",
    rateLimit: "pairStart",
    handle: (ctx) =>
      Effect.gen(function* () {
        const pairing = yield* PairingService;

        return yield* respond(
          readJson(ctx.request, MachineInfo).pipe(
            Effect.flatMap((machine) => pairing.start(machine)),
          ),
        );
      }),
  },
  {
    method: "POST",
    path: "/v1/environments/pair/poll",
    rateLimit: "pairPoll",
    handle: (ctx) =>
      Effect.gen(function* () {
        const pairing = yield* PairingService;

        return yield* respond(
          readJson(ctx.request, PairPollRequest).pipe(
            Effect.flatMap((body) => pairing.poll(body.pollSecret)),
          ),
        );
      }),
  },
  {
    method: "POST",
    path: "/v1/environments/pair/approve",
    handle: (ctx) =>
      Effect.gen(function* () {
        const pairing = yield* PairingService;
        const approved = Effect.gen(function* () {
          const user = yield* requireUser(ctx);
          const body = yield* readJson(ctx.request, PairApproveRequest);

          return yield* pairing.approve({ user, clientIp: ctx.clientIp }, body);
        });

        return yield* respond(approved);
      }),
  },
  {
    method: "POST",
    path: "/v1/environments/:id/heartbeat",
    handle: (ctx) =>
      Effect.gen(function* () {
        const environments = yield* EnvironmentService;
        const beat = Effect.gen(function* () {
          const ownEnvironmentId = yield* requireMachine(ctx);
          const body = yield* readJson(ctx.request, HeartbeatRequest);

          return yield* environments.heartbeat(ownEnvironmentId, ctx.params.id ?? "", body);
        });

        return yield* respond(beat);
      }),
  },
  {
    method: "DELETE",
    path: "/v1/environments/:id",
    handle: (ctx) =>
      Effect.gen(function* () {
        const environments = yield* EnvironmentService;

        return yield* respondEmpty(
          environmentActor(ctx).pipe(
            Effect.flatMap((actor) => environments.remove(actor, ctx.params.id ?? "")),
          ),
        );
      }),
  },
];

const settingsRoutes: ReadonlyArray<Route> = [
  {
    method: "GET",
    path: "/v1/settings",
    handle: (ctx) =>
      Effect.gen(function* () {
        const settings = yield* SettingsService;

        return yield* respond(
          requireUser(ctx).pipe(Effect.flatMap((user) => settings.get(user.id))),
        );
      }),
  },
  {
    method: "PUT",
    path: "/v1/settings",
    handle: (ctx) =>
      Effect.gen(function* () {
        const settings = yield* SettingsService;
        const saved = Effect.gen(function* () {
          const user = yield* requireUser(ctx);
          const body = yield* readJson(ctx.request, PutSettingsRequest);

          return yield* settings.put(user.id, body);
        });

        return yield* respond(saved);
      }),
  },
];

/** Telemetry ignores any Authorization header. It keeps only the optional peppered account hash an event carries, never a user id or the sender's address. */
const telemetryRoutes: ReadonlyArray<Route> = [
  {
    method: "POST",
    path: "/v1/telemetry/events",
    rateLimit: "telemetry",
    handle: (ctx) =>
      Effect.gen(function* () {
        const telemetry = yield* TelemetryService;
        const ingested = readJson(ctx.request, TelemetryBatch, TELEMETRY_MAX_BODY_BYTES).pipe(
          Effect.flatMap((batch) => telemetry.ingest(batch, ctx.clientIp)),
        );

        return yield* respond(ingested, 202);
      }),
  },
  {
    method: "GET",
    path: "/metrics",
    handle: (ctx) =>
      Effect.gen(function* () {
        const metrics = yield* MetricsService;
        const rendered = authorizeMetrics(ctx).pipe(Effect.flatMap(() => metrics.render()));

        return yield* respondWith(
          rendered,
          (text) =>
            new Response(text, {
              headers: { "Content-Type": "text/plain; version=0.0.4; charset=utf-8" },
            }),
        );
      }),
  },
];

export const apiRoutes: ReadonlyArray<Route> = [
  ...environmentRoutes,
  ...settingsRoutes,
  ...telemetryRoutes,
];
