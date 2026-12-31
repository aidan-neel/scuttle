import type { Database } from "bun:sqlite";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { ServerConfig } from "../config.ts";
import type * as EventBus from "./EventBus.ts";
import type { ProviderService } from "./ProviderService.ts";
import { makeQuotaFailover, withQuotaFailover } from "./quotaFailover.ts";
import { scuttleMcpServerFor } from "./scuttleMcpRegistry.ts";
import { makeSessionRollovers } from "./sessionRollover.ts";
import { UsageLimitService } from "./UsageLimitService.ts";

/** Session rollovers for a thread service, and the same ones with quota failover ahead of them. */
export const makeThreadRollovers = Effect.fn("ThreadService.makeRollovers")(function* (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly providers: ProviderService["Service"];
  readonly config: ServerConfig["Service"];
  readonly isDisposed: () => boolean;
}) {
  const { db, eventBus, providers, config, isDisposed } = deps;
  const rollovers = makeSessionRollovers({
    db,
    eventBus,
    getProviderConfig: (id) =>
      Effect.runPromise(
        providers.getConfig(id).pipe(Effect.option, Effect.map(Option.getOrUndefined)),
      ),
    mcpServerFor: (claims) => scuttleMcpServerFor(config.apiBaseUrlRef, claims),
    apiBaseUrl: () => config.apiBaseUrlRef.url,
    authToken: config.authToken,
    skillsRoot: config.skillsRoot,
    dataDir: config.dataDir,
    isDisposed,
  });
  yield* Effect.addFinalizer(() => Effect.sync(rollovers.dispose));

  const usageLimits = Option.getOrUndefined(yield* Effect.serviceOption(UsageLimitService));
  const failover = makeQuotaFailover({
    db,
    eventBus,
    providers: () => Effect.runSync(providers.listSnapshots()),
    limits: () => (usageLimits ? Effect.runSync(usageLimits.cached()) : []),
    isDisposed,
  });
  return { rollovers, turnRollovers: withQuotaFailover(rollovers, failover) };
});
