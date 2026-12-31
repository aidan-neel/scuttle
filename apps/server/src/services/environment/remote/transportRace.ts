import { HealthStatus, type LinkedEnvironment, type RemoteFailureReason } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { CloudFetch } from "../../../cloud/cloudClient.ts";
import {
  directOptions,
  type Endpoint,
  resolveDirect,
  type ResolveAddresses,
} from "./reachabilityGuard.ts";
import { makePeerTokens } from "./peerTokens.ts";
import type { RemoteAccess } from "./remoteAccess.ts";

export const DIRECT_TIMEOUT_MS = 800;
export const RELAY_TIMEOUT_MS = 8_000;
export const DEFAULT_REMOTE_REQUEST_TIMEOUT_MS = 30_000;
export const DIRECT_PREFERENCE_MS = 25;
export const DIRECT_NEGATIVE_CACHE_MS = 30_000;

export type RemoteRoute = Endpoint & {
  readonly route: "direct" | "relay" | "ssh";
  readonly rttMs: number;
};

type Unavailable = {
  readonly route: "unavailable";
  readonly reason: RemoteFailureReason;
  readonly message: string;
};

const unavailable = (reason: RemoteFailureReason, message: string): Unavailable => ({
  route: "unavailable",
  reason,
  message,
});

const offline = unavailable("offline", "The remote environment is offline.");
const timedOut = unavailable("timeout", "The remote health check timed out.");
const wrongIdentity = unavailable(
  "rejected",
  "The direct address did not identify the linked environment.",
);
const decodeHealth = Schema.decodeUnknownOption(Schema.fromJsonString(HealthStatus));

export const readRemoteBody = async (response: Response, limit: number) => {
  if (!response.body) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;

  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > limit) return null;
    chunks.push(chunk);
  }

  return Buffer.concat(chunks, size);
};

export const makeTransportRace = (options: {
  readonly access: RemoteAccess;
  readonly fetch: CloudFetch;
  readonly resolveAddresses?: ResolveAddresses | undefined;
  readonly now?: (() => number) | undefined;
}) => {
  const { access, fetch, now = Date.now } = options;
  const failures = new Map<string, number>();
  const peerTokens = makePeerTokens({ access, fetch });
  const directKey = (env: LinkedEnvironment, base: string | undefined) => `${env.id}:${base}`;

  const probe = (
    env: LinkedEnvironment,
    route: Exclude<RemoteRoute["route"], "ssh">,
    baseUrl: string,
    allowLegacyRelay = false,
  ) =>
    Effect.tryPromise({
      try: async (signal): Promise<RemoteRoute | Unavailable> => {
        const started = now();
        const address =
          route === "direct" ? await resolveDirect(baseUrl, options.resolveAddresses) : { baseUrl };
        if (!address) {
          return unavailable(
            "rejected",
            "The advertised address is not a private network address.",
          );
        }

        signal.throwIfAborted();
        const token = route === "direct" ? peerTokens.get(env.id) : undefined;
        const endpoint: Endpoint = { ...address, ...(token === undefined ? {} : { token }) };
        const url = `${endpoint.baseUrl}/api/health`;
        const response = await fetch(url, {
          method: "GET",
          redirect: "manual",
          signal,
          ...(route === "relay"
            ? { headers: access.signRelayHeaders(url) }
            : directOptions(endpoint)),
        });

        if (route === "relay" || !response.ok) {
          void response.body?.cancel();
        }

        if (!response.ok && !(allowLegacyRelay && response.status === 404)) {
          if (route === "relay" && response.status === 401) {
            return unavailable("rejected", "The relay rejected the health check.");
          }

          if (route === "direct" && response.status === 401) {
            peerTokens.renew(env.id, () => failures.delete(directKey(env, baseUrl)));
            return unavailable("rejected", "The direct address needs a new sign-in.");
          }

          if (response.status === 404)
            return unavailable("outdated", "The peer does not support health checks.");

          return offline;
        }

        if (route === "direct") {
          const body = await readRemoteBody(response, 64 * 1024);
          const health = decodeHealth(body?.toString());
          if (health._tag === "None" || health.value.linkedEnvironment?.id !== env.id) {
            return wrongIdentity;
          }
        }

        return { route, ...endpoint, rttMs: Math.max(0, now() - started) };
      },
      catch: () => offline,
    }).pipe(
      Effect.orElseSucceed(() => offline),
      Effect.timeoutOrElse({
        duration: route === "direct" ? DIRECT_TIMEOUT_MS : RELAY_TIMEOUT_MS,
        orElse: () => Effect.succeed(timedOut),
      }),
    );

  const race = Effect.fn("TransportRace.race")(function* (
    env: LinkedEnvironment,
    exclude?: RemoteRoute["route"],
    allowLegacyRelay = false,
  ): Effect.fn.Return<RemoteRoute | Unavailable> {
    const base = env.reachability?.replace(/\/+$/, "");
    const key = directKey(env, base);
    const direct = base && exclude !== "direct" && (failures.get(key) ?? 0) <= now();
    const relay =
      exclude !== "relay" && access.hasSession() && (env.relayConnected || env.status === "online");
    if (!direct && !relay) return offline;

    const relayProbe = probe(env, "relay", access.relayHttpBase(env.id), allowLegacyRelay).pipe(
      Effect.flatMap((result) => {
        if (result.route !== "unavailable" || result.reason !== "rejected")
          return Effect.succeed(result);

        return access
          .confirmSessionStillValid(fetch)
          .pipe(
            Effect.map((valid) =>
              valid ? result : unavailable("signed-out", "Sign in to Scuttle Connect again."),
            ),
          );
      }),
    );
    if (!direct || !base) return yield* relayProbe;

    const tokenBefore = peerTokens.get(env.id);
    const directProbe = probe(env, "direct", base);
    let result: RemoteRoute | Unavailable;
    if (relay) {
      let directDone = false;
      const firstSuccess = (outcome: RemoteRoute | Unavailable) =>
        outcome.route === "unavailable" ? Effect.fail(outcome) : Effect.succeed(outcome);
      result = yield* Effect.race(
        directProbe.pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              directDone = true;
            }),
          ),
          Effect.flatMap(firstSuccess),
        ),
        relayProbe.pipe(
          Effect.flatMap(firstSuccess),
          Effect.tap(() => (directDone ? Effect.void : Effect.sleep(DIRECT_PREFERENCE_MS))),
        ),
      ).pipe(Effect.catch((error) => Effect.succeed(error)));
    } else {
      result = yield* directProbe;
    }

    const token = peerTokens.get(env.id);
    const gotToken = token !== undefined && token !== tokenBefore;
    if (result.route === "direct" || gotToken) failures.delete(key);
    else failures.set(key, now() + DIRECT_NEGATIVE_CACHE_MS);

    return result;
  });

  return race;
};
