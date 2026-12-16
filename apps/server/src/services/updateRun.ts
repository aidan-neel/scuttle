import type {
  ApplyUpdateResult,
  EnvironmentUpdateItem,
  EnvironmentUpdateReport,
  EnvironmentUpdateRequestId,
  EnvironmentUpdateRun,
  UpdateOverview,
} from "@scuttle/contracts";
import { EnvironmentUpdateRequestId as RequestIdSchema } from "@scuttle/contracts";
import type { ProviderId } from "@scuttle/shared/ids";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import {
  buildUpdateReport,
  isStale,
  pendingItems,
  providerItemId,
  SCUTTLE_ITEM_ID,
} from "./updateReport.ts";

const DESKTOP_INSTALL_MESSAGE = "The desktop app installs this update when Scuttle is idle.";

export interface UpdateRunDeps {
  readonly isDesktop: boolean;
  readonly scope: Scope.Scope;
  readonly getOverview: (options: { readonly refresh: boolean }) => Effect.Effect<UpdateOverview>;
  readonly updateProvider: (
    id: ProviderId,
  ) => Effect.Effect<ApplyUpdateResult, { readonly message: string }>;
  readonly applyWebUpdate: () => Effect.Effect<ApplyUpdateResult, { readonly message: string }>;
  readonly newRequestId?: () => string;
}

interface Target {
  readonly item: EnvironmentUpdateItem;
  readonly apply: Effect.Effect<ApplyUpdateResult, { readonly message: string }>;
}

const nowIso = Clock.currentTimeMillis.pipe(Effect.map((ms) => new Date(ms).toISOString()));

/**
 * One "update everything" run at a time. A run converges every pending item to its latest version,
 * so a rerun after a restart finds nothing left and finishes at once.
 */
export const makeUpdateRunner = (deps: UpdateRunDeps) => {
  const newRequestId = deps.newRequestId ?? (() => crypto.randomUUID());
  const outcomes = new Map<string, EnvironmentUpdateItem>();
  let run: EnvironmentUpdateRun | undefined;
  let installAppRequested = false;

  const record = (item: EnvironmentUpdateItem, patch: Partial<EnvironmentUpdateItem>) => {
    const { message: _message, ...rest } = item;
    outcomes.set(item.id, { ...rest, ...patch });
  };

  const planTargets = (overview: UpdateOverview) => {
    const pending = pendingItems(overview, deps.isDesktop);
    const targets: Target[] = [];
    const settled = (item: EnvironmentUpdateItem) => {
      const previous = outcomes.get(item.id);

      return previous?.state === "updated" && !isStale(previous, item);
    };

    for (const status of overview.providers) {
      const id = providerItemId(status);
      const item = pending.get(id);
      if (item?.state !== "available" || settled(item)) continue;
      const sharesBinary =
        status.providerKind !== "acp-registry" && targets.some((target) => target.item.id === id);
      if (sharesBinary) continue;
      targets.push({ item, apply: deps.updateProvider(status.providerId) });
    }

    const scuttle = pending.get(SCUTTLE_ITEM_ID);

    return { targets, scuttle: scuttle !== undefined && !settled(scuttle) ? scuttle : undefined };
  };

  const applyTarget = (target: Target) =>
    target.apply.pipe(
      Effect.match({
        onSuccess: (result) =>
          record(target.item, {
            state: result.reloadRequired ? "restart-required" : "updated",
            message: result.message.slice(0, 300),
          }),
        onFailure: (error) =>
          record(target.item, { state: "failed", message: error.message.slice(0, 300) }),
      }),
    );

  const applyScuttle = (item: EnvironmentUpdateItem) => {
    if (item.state === "manual") return Effect.sync(() => outcomes.set(item.id, item));
    if (!deps.isDesktop) return applyTarget({ item, apply: deps.applyWebUpdate() });

    return Effect.sync(() => {
      installAppRequested = true;
      record(item, { state: "updating", message: DESKTOP_INSTALL_MESSAGE });
    });
  };

  const execute = (started: EnvironmentUpdateRun) =>
    Effect.gen(function* () {
      const plan = planTargets(yield* deps.getOverview({ refresh: true }));
      outcomes.clear();
      for (const target of plan.targets) {
        record(target.item, { state: "updating" });
        yield* applyTarget(target);
      }
      if (plan.scuttle !== undefined) {
        if (plan.scuttle.state !== "manual") record(plan.scuttle, { state: "updating" });
        yield* applyScuttle(plan.scuttle);
      }
    }).pipe(
      Effect.ensuring(
        Effect.gen(function* () {
          run = { ...started, phase: "finished", finishedAt: yield* nowIso };
        }),
      ),
    );

  const applyAll = Effect.fn("UpdateService.applyAll")(function* (options?: {
    readonly requestId?: EnvironmentUpdateRequestId;
  }) {
    const startedAt = yield* nowIso;
    const sameRequest = options?.requestId !== undefined && run?.requestId === options.requestId;
    if (run !== undefined && (run.phase === "running" || sameRequest)) return run;

    const started: EnvironmentUpdateRun = {
      requestId: options?.requestId ?? RequestIdSchema.make(newRequestId()),
      phase: "running",
      startedAt,
    };
    run = started;
    yield* execute(started).pipe(Effect.forkIn(deps.scope));

    return started;
  });

  const report = Effect.fn("UpdateService.report")(function* () {
    const overview = yield* deps.getOverview({ refresh: false });
    const pending = pendingItems(overview, deps.isDesktop);
    if (pending.get(SCUTTLE_ITEM_ID)?.state !== "available") installAppRequested = false;

    return buildUpdateReport({
      pending,
      outcomes,
      run,
      checkedAt: overview.checkedAt,
    }) satisfies EnvironmentUpdateReport;
  });

  const installAppPending = () => Effect.sync(() => installAppRequested);

  return { applyAll, report, installAppPending };
};
