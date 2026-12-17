import { describe, expect, it } from "bun:test";
import {
  type ApplyUpdateResult,
  type AppUpdateComponentStatus,
  EnvironmentUpdateRequestId,
  type ProviderUpdateStatus,
  type UpdateOverview,
} from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { makeUpdateRunner, type UpdateRunDeps } from "../../src/services/updateRun.ts";

const CHECKED_AT = "2026-12-10T00:00:00.000Z";

const component = (
  kind: "web" | "desktop",
  patch: Partial<AppUpdateComponentStatus> = {},
): AppUpdateComponentStatus => ({
  component: kind,
  currentVersion: "0.1.0",
  status: "up-to-date",
  canSelfUpdate: false,
  source: "github-release",
  checkedAt: CHECKED_AT,
  ...patch,
});

const provider = (
  kind: ProviderUpdateStatus["providerKind"],
  id: string,
  patch: Partial<ProviderUpdateStatus> = {},
): ProviderUpdateStatus => ({
  providerId: ProviderId.make(id),
  providerKind: kind,
  providerName: kind,
  currentVersion: "1.0.0",
  latestVersion: "1.1.0",
  status: "available",
  canSelfUpdate: true,
  updateMethod: "npm",
  checkedAt: CHECKED_AT,
  ...patch,
});

const overviewOf = (patch: Partial<UpdateOverview> = {}): UpdateOverview => ({
  web: component("web"),
  desktop: component("desktop"),
  providers: [],
  checkedAt: CHECKED_AT,
  ...patch,
});

const ok = (
  message: string,
  target: ApplyUpdateResult["target"] = "provider",
): ApplyUpdateResult => ({
  ok: true,
  target,
  reloadRequired: false,
  message,
});

const withRunner = (
  deps: Omit<UpdateRunDeps, "scope" | "isDesktop"> & { readonly isDesktop?: boolean },
  body: (runner: ReturnType<typeof makeUpdateRunner>) => Effect.Effect<void>,
) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scope = yield* Effect.scope;
        yield* body(makeUpdateRunner({ isDesktop: false, ...deps, scope }));
      }),
    ),
  );

const settle = () => Effect.promise(() => new Promise<void>((resolve) => setTimeout(resolve, 10)));

describe("update report", () => {
  it("lists only the Scuttle item and leaves provider CLI updates for Settings", async () => {
    const overview = overviewOf({
      web: component("web", { status: "available", canSelfUpdate: true, latestVersion: "0.2.0" }),
      providers: [
        provider("codex", "codex-1"),
        provider("claude", "claude-1", { status: "up-to-date" }),
        provider("antigravity", "agy", { status: "manual", canSelfUpdate: false }),
      ],
    });

    await withRunner(
      {
        getOverview: () => Effect.succeed(overview),
        applyWebUpdate: () => Effect.die("unused"),
      },
      (runner) =>
        Effect.gen(function* () {
          const report = yield* runner.report();
          expect(report.run).toBeUndefined();
          expect(report.items.map((item) => [item.id, item.state])).toEqual([
            ["scuttle", "available"],
          ]);
        }),
    );
  });

  it("reports the desktop component as available when running inside the desktop app", async () => {
    const overview = overviewOf({
      desktop: component("desktop", { status: "available", latestVersion: "0.2.0" }),
    });

    await withRunner(
      {
        isDesktop: true,
        getOverview: () => Effect.succeed(overview),
        applyWebUpdate: () => Effect.die("unused"),
      },
      (runner) =>
        Effect.gen(function* () {
          const [item] = (yield* runner.report()).items;
          expect(item).toMatchObject({ id: "scuttle", state: "available", latestVersion: "0.2.0" });
        }),
    );
  });
});

describe("applyAll", () => {
  it("runs one Scuttle update at a time and returns the running run to a second caller", async () => {
    const gate = Deferred.makeUnsafe<void>();
    let webUpdates = 0;
    let current = overviewOf({
      web: component("web", { status: "available", canSelfUpdate: true, latestVersion: "0.2.0" }),
      providers: [provider("codex", "codex-1")],
    });

    await withRunner(
      {
        getOverview: () => Effect.sync(() => current),
        applyWebUpdate: () =>
          Deferred.await(gate).pipe(
            Effect.map(() => {
              webUpdates += 1;
              return ok("Scuttle updated to v0.2.0.", "web");
            }),
          ),
        newRequestId: () => "run-1",
      },
      (runner) =>
        Effect.gen(function* () {
          const first = yield* runner.applyAll();
          const second = yield* runner.applyAll({
            requestId: EnvironmentUpdateRequestId.make("other"),
          });
          expect(first.requestId).toBe(EnvironmentUpdateRequestId.make("run-1"));
          expect(second).toEqual(first);
          yield* settle();

          const during = yield* runner.report();
          expect(during.run?.phase).toBe("running");
          expect(during.items.map((item) => [item.id, item.state])).toEqual([
            ["scuttle", "updating"],
          ]);

          current = overviewOf();
          yield* Deferred.succeed(gate, undefined);
          yield* settle();

          const after = yield* runner.report();
          expect(webUpdates).toBe(1);
          expect(after.run?.phase).toBe("finished");
          expect(after.items.map((item) => [item.id, item.state])).toEqual([
            ["scuttle", "updated"],
          ]);
        }),
    );
  });

  it("finishes a repeated request without starting it again", async () => {
    let overviewCalls = 0;

    await withRunner(
      {
        getOverview: () =>
          Effect.sync(() => {
            overviewCalls += 1;
            return overviewOf();
          }),
        applyWebUpdate: () => Effect.die("unused"),
      },
      (runner) =>
        Effect.gen(function* () {
          const requestId = EnvironmentUpdateRequestId.make("req-1");
          yield* runner.applyAll({ requestId });
          yield* settle();
          const calls = overviewCalls;

          const again = yield* runner.applyAll({ requestId });
          yield* settle();
          expect(again.phase).toBe("finished");
          expect(overviewCalls).toBe(calls);
        }),
    );
  });

  it("records a failed Scuttle update cleanly without touching providers", async () => {
    const overview = overviewOf({
      web: component("web", { status: "available", canSelfUpdate: true, latestVersion: "0.2.0" }),
      providers: [provider("codex", "codex-1")],
    });

    await withRunner(
      {
        getOverview: () => Effect.succeed(overview),
        applyWebUpdate: () => Effect.fail({ message: "download failed" }),
      },
      (runner) =>
        Effect.gen(function* () {
          yield* runner.applyAll();
          yield* settle();
          const report = yield* runner.report();
          expect(report.items.map((item) => [item.id, item.state, item.message])).toEqual([
            ["scuttle", "failed", "download failed"],
          ]);
        }),
    );
  });

  it("reports a restart when the web update requires a reload", async () => {
    const overview = overviewOf({
      web: component("web", { status: "available", canSelfUpdate: true, latestVersion: "0.2.0" }),
    });

    await withRunner(
      {
        getOverview: () => Effect.succeed(overview),
        applyWebUpdate: () =>
          Effect.succeed({ ...ok("Reload Scuttle.", "web"), reloadRequired: true }),
      },
      (runner) =>
        Effect.gen(function* () {
          yield* runner.applyAll();
          yield* settle();

          const [item] = (yield* runner.report()).items;
          expect(item).toMatchObject({ id: "scuttle", state: "restart-required" });
        }),
    );
  });

  it("asks the desktop app to install its own update instead of installing it", async () => {
    const overview = overviewOf({
      desktop: component("desktop", { status: "available", latestVersion: "0.2.0" }),
    });

    await withRunner(
      {
        isDesktop: true,
        getOverview: () => Effect.succeed(overview),
        applyWebUpdate: () => Effect.die("the server must not install the desktop app"),
      },
      (runner) =>
        Effect.gen(function* () {
          expect(yield* runner.installAppPending()).toBe(false);
          yield* runner.applyAll();
          yield* settle();
          const [item] = (yield* runner.report()).items;
          expect(item?.state).toBe("updating");
          expect(yield* runner.installAppPending()).toBe(true);
        }),
    );
  });
});
