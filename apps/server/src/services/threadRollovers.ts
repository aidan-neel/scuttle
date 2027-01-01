import type { Database } from "bun:sqlite";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { ServerConfig } from "../config.ts";
import type * as EventBus from "./EventBus.ts";
import type { ProviderService } from "./ProviderService.ts";
import { listQuotaHandoffs } from "./quotaHandoffStore.ts";
import { rolloverThreadSession } from "./threadCompaction.ts";
import { makeQuotaFailover, type QuotaFailoverDeps, withQuotaFailover } from "./quotaFailover.ts";
import { scuttleMcpServerFor } from "./scuttleMcpRegistry.ts";
import { makeSessionRollovers } from "./sessionRollover.ts";
import { UsageLimitService } from "./UsageLimitService.ts";

// Only the quota service publishes through this adapter. Roll over before listeners or a
// synchronous retry see the new account paired with the old provider session.
export const makeQuotaSessionFailover = (deps: QuotaFailoverDeps) =>
  makeQuotaFailover({
    ...deps,
    eventBus: {
      ...deps.eventBus,
      publishSync(event) {
        if (event.kind !== "thread.upserted") return deps.eventBus.publishSync(event);
        const { thread } = event;
        const handoff = listQuotaHandoffs(deps.db, thread.id)[0];
        if (
          handoff?.to.providerId !== thread.modelSelection.providerId ||
          handoff.createdAt !== thread.updatedAt
        )
          return deps.eventBus.publishSync(event);
        const result = rolloverThreadSession({ db: deps.db, thread, summary: handoff.summary });
        deps.eventBus.publishSync({ ...event, thread: result.thread });
      },
    },
  });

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
  const failover = makeQuotaSessionFailover({
    db,
    eventBus,
    providers: () => Effect.runSync(providers.listSnapshots()),
    limits: () => (usageLimits ? Effect.runSync(usageLimits.cached()) : []),
    isDisposed,
  });
  return { rollovers, turnRollovers: withQuotaFailover(rollovers, failover) };
});
