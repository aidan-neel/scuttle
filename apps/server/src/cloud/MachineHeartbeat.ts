import {
  type EnvironmentBinding,
  type EnvironmentUpdateRequestId,
  HeartbeatResponse,
} from "@scuttle/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as ServerConfig from "../config.ts";
import * as UpdateService from "../services/UpdateService.ts";
import { type CloudFetch, makeCloudClient } from "./cloudClient.ts";
import { CloudRequestError, CloudSignedOutError } from "./cloudErrors.ts";
import { normalizeCloudUrl } from "./cloudUrl.ts";
import { reachability } from "./reachability.ts";
import { type MachineCreds, readMachineCreds } from "./machineCreds.ts";

const RETRY_SECONDS = 30;
const MIN_SECONDS = 5;
const MAX_SECONDS = 300;
const REVOKED_SKIP_MS = 15 * 60_000;
const REPORT_TIMEOUT = Duration.seconds(10);

export interface MachineHeartbeatOptions {
  /** The loop runs only when an entrypoint passes the CLI's pairing file, so tests never read the real home. */
  readonly credsPath: string | null;
  readonly reachabilityUrl?: string | undefined;
  readonly fetch?: CloudFetch | undefined;
}

export class MachineHeartbeat extends Context.Service<
  MachineHeartbeat,
  {
    readonly current: () => Effect.Effect<EnvironmentBinding | null>;
  }
>()("scuttle/server/MachineHeartbeat") {}

const clampSeconds = (seconds: number): number =>
  Number.isFinite(seconds) ? Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, seconds)) : RETRY_SECONDS;

export const layer = (options: MachineHeartbeatOptions) =>
  Layer.effect(
    MachineHeartbeat,
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const updates = yield* UpdateService.UpdateService;
      const client = makeCloudClient(options.fetch ?? ((input, init) => fetch(input, init)));
      const state: {
        binding: EnvironmentBinding | null;
        revoked: { token: string; until: number } | null;
        startedRequestId: string | null;
      } = {
        binding: null,
        revoked: null,
        startedRequestId: null,
      };

      const startRequestedRun = (requestId: EnvironmentUpdateRequestId) =>
        requestId === state.startedRequestId
          ? Effect.void
          : updates.applyAll({ requestId }).pipe(
              Effect.map((run) => {
                state.startedRequestId = run.requestId;
              }),
            );

      const initialUrl = config.apiBaseUrlRef.url;
      const heartbeatBody = updates.report().pipe(
        Effect.timeoutOption(REPORT_TIMEOUT),
        Effect.map((report) => {
          const local = config.apiBaseUrlRef.url;
          const bound = config.port === 0 && local === initialUrl ? "" : local;
          const direct = reachability(bound, options.reachabilityUrl);
          return {
            ...(direct ? { reachability: direct } : {}),
            scuttleVersion: config.version,
            localServer: "up" as const,
            ...(Option.isSome(report) ? { updates: report.value } : {}),
          };
        }),
      );

      const beat = (creds: MachineCreds, baseUrl: string) =>
        heartbeatBody.pipe(
          Effect.flatMap((body) =>
            client.request(
              {
                baseUrl,
                method: "POST",
                path: `/v1/environments/${encodeURIComponent(creds.environmentId)}/heartbeat`,
                token: creds.machineToken,
                body,
              },
              HeartbeatResponse,
            ),
          ),
          Effect.tap((response) =>
            response.updateRequest === undefined
              ? Effect.void
              : startRequestedRun(response.updateRequest.id),
          ),
          Effect.match({
            onSuccess: (response) => {
              state.binding = { id: creds.environmentId, name: creds.environmentName };

              return clampSeconds(response.nextHeartbeatSeconds);
            },
            onFailure: (error) => {
              const rejected =
                error instanceof CloudSignedOutError ||
                (error instanceof CloudRequestError && error.status === 404);
              if (rejected) state.binding = null;

              return rejected ? null : RETRY_SECONDS;
            },
          }),
        );

      const iteration = Effect.gen(function* () {
        const creds = options.credsPath === null ? null : readMachineCreds(options.credsPath);
        const baseUrl = creds === null ? null : normalizeCloudUrl(creds.server);
        if (creds === null || baseUrl === null) {
          state.binding = null;

          return RETRY_SECONDS;
        }

        const now = yield* Clock.currentTimeMillis;
        const { revoked } = state;
        if (revoked !== null && revoked.token === creds.machineToken && now < revoked.until) {
          return RETRY_SECONDS;
        }

        const next = yield* beat(creds, baseUrl);
        if (next !== null) return next;

        state.revoked = { token: creds.machineToken, until: now + REVOKED_SKIP_MS };

        return RETRY_SECONDS;
      });

      if (options.credsPath !== null) {
        yield* iteration.pipe(
          Effect.flatMap((seconds) => Effect.sleep(Duration.seconds(seconds))),
          Effect.forever,
          Effect.forkScoped,
        );
      }

      return MachineHeartbeat.of({ current: () => Effect.sync(() => state.binding) });
    }),
  );
