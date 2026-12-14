import {
  type EnvironmentUpdateReport,
  EnvironmentUpdateRequestId,
  type EnvironmentUpdateRun,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as UpdateService from "../../src/services/UpdateService.ts";

export const REPORT: EnvironmentUpdateReport = {
  checkedAt: "2026-12-10T00:00:00.000Z",
  items: [
    {
      id: "provider:codex",
      kind: "provider",
      name: "Codex",
      providerKind: "codex",
      currentVersion: "1.0.0",
      latestVersion: "1.1.0",
      state: "available",
    },
  ],
};

export const makeFakeUpdates = (report: EnvironmentUpdateReport = REPORT) => {
  const applyCalls: Array<string | undefined> = [];
  const unused = () => Effect.die("not used by this test");
  const service = UpdateService.UpdateService.of({
    getOverview: unused,
    checkProvider: unused,
    updateProvider: unused,
    applyWebUpdate: unused,
    applyAll: (options) =>
      Effect.sync((): EnvironmentUpdateRun => {
        applyCalls.push(options?.requestId);

        return {
          requestId: options?.requestId ?? EnvironmentUpdateRequestId.make("local-run"),
          phase: "running",
          startedAt: "2026-12-10T00:00:00.000Z",
        };
      }),
    report: () => Effect.succeed(report),
    installAppPending: () => Effect.succeed(false),
    autoInstallStatus: () =>
      Effect.succeed({ installRequested: false, busy: false, autoUpdate: false }),
  });

  return { applyCalls, layer: Layer.succeed(UpdateService.UpdateService, service) };
};
