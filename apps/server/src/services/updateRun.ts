import type {
  ApplyUpdateResult,
  EnvironmentUpdateItem,
  EnvironmentUpdateReport,
  EnvironmentUpdateRequestId,
  EnvironmentUpdateRun,
  UpdateOverview,
} from "@scuttle/contracts";
import { EnvironmentUpdateRequestId as RequestIdSchema } from "@scuttle/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import { buildUpdateReport, isStale, pendingItems, SCUTTLE_ITEM_ID } from "./updateReport.ts";

const DESKTOP_INSTALL_MESSAGE = "The desktop app installs this update when Scuttle is idle.";

export interface UpdateRunDeps {
  readonly isDesktop: boolean;
  readonly scope: Scope.Scope;
  readonly getOverview: (options: { readonly refresh: boolean }) => Effect.Effect<UpdateOverview>;
  readonly applyWebUpdate: () => Effect.Effect<ApplyUpdateResult, { readonly message: string }>;
  readonly newRequestId?: () => string;
}

const nowIso = Clock.currentTimeMillis.pipe(Effect.map((ms) => new Date(ms).toISOString()));

/**
 * One Scuttle update run at a time. Provider CLIs are updated from Settings and by
 * `makeProviderAutoUpdate`, never here.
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

  const planScuttle = (overview: UpdateOverview): EnvironmentUpdateItem | undefined => {
    const scuttle = pendingItems(overview, deps.isDesktop).get(SCUTTLE_ITEM_ID);
    if (scuttle === undefined) return undefined;
    const previous = outcomes.get(scuttle.id);
    if (previous?.state === "updated" && !isStale(previous, scuttle)) return undefined;

    return scuttle;
  };

  const applyScuttle = (item: EnvironmentUpdateItem) => {
    if (item.state === "manual") return Effect.sync(() => outcomes.set(item.id, item));
    if (deps.isDesktop) {
      return Effect.sync(() => {
        installAppRequested = true;
        record(item, { state: "updating", message: DESKTOP_INSTALL_MESSAGE });
      });
    }

    return deps.applyWebUpdate().pipe(
      Effect.match({
        onSuccess: (result) =>
          record(item, {
            state: result.reloadRequired ? "restart-required" : "updated",
            message: result.message.slice(0, 300),
          }),
        onFailure: (error) =>
          record(item, { state: "failed", message: error.message.slice(0, 300) }),
      }),
    );
  };

  const execute = (started: EnvironmentUpdateRun) =>
    Effect.gen(function* () {
      const scuttle = planScuttle(yield* deps.getOverview({ refresh: true }));
      outcomes.clear();
      if (scuttle !== undefined) {
        if (scuttle.state !== "manual") record(scuttle, { state: "updating" });
        yield* applyScuttle(scuttle);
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
