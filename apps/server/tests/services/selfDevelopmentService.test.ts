import { afterEach, beforeEach, expect, it } from "bun:test";
import * as FS from "node:fs";
import * as Path from "node:path";
import { SelfDevStatus, SelfDevApplyResult } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { EventBus } from "../../src/services/EventBus.ts";
import { layer, SelfDevelopmentService } from "../../src/services/SelfDevelopmentService.ts";
import {
  detectChangedAreas,
  isScuttleRepoRoot,
  verifyTrustedCheckout,
} from "../../src/services/selfDev/scuttleCheckout.ts";
import { until } from "../support/crewHarness.ts";
import { gitSync } from "../support/gitRepo.ts";
import {
  checkout,
  openSelfDev,
  tempRoot,
  fixtureBuilder,
  writeFile,
} from "../support/selfDevHarness.ts";
import { removeDir } from "../support/removeDir.ts";

let root: string;
let app: Awaited<ReturnType<typeof openSelfDev>>;
const manifest = () => Path.join(root, "self-dev-runtime.json");
beforeEach(() => {
  root = tempRoot();
});
afterEach(async () => {
  await app?.runtime.dispose();
  removeDir(root);
});

it("trusts only the registered repo and linked worktrees, including paths with spaces", async () => {
  const repo = checkout(root, "source");
  const linked = Path.join(root, "my worktree");
  gitSync(repo, "worktree", "add", "-qb", "feature", linked);
  expect(isScuttleRepoRoot(repo)).toBe(true);
  expect(isScuttleRepoRoot(root)).toBe(false);
  expect(await Effect.runPromise(verifyTrustedCheckout(repo, repo))).toBe(true);
  expect(await Effect.runPromise(verifyTrustedCheckout(repo, linked))).toBe(true);
  expect(await Effect.runPromise(verifyTrustedCheckout(repo, checkout(root, "unrelated")))).toBe(
    false,
  );
  writeFile(linked, "apps/web/new file.ts");
  gitSync(linked, "add", ".");
  gitSync(linked, "commit", "-qm", "web");
  expect((await Effect.runPromise(detectChangedAreas(linked))).changedAreas).toEqual(["web"]);
  writeFile(linked, "apps/server/server.ts");
  writeFile(linked, "crates/native/lib.rs");
  writeFile(linked, "apps/desktop/src-tauri/main.rs");
  const changed = await Effect.runPromise(detectChangedAreas(linked));
  expect(changed.changedAreas.sort()).toEqual(["native", "server", "web"]);
  expect(changed.nativeChangedFiles).toHaveLength(2);
  writeFile(repo, "packages/contracts/api.ts");
  expect((await Effect.runPromise(detectChangedAreas(repo, "absent"))).changedAreas.sort()).toEqual(
    ["server", "web"],
  );
}, 30000);

it("validates routes and keeps acknowledged web assets until revert", async () => {
  app = await openSelfDev(root);
  const { route, project, swaps } = app;
  const decode = Schema.decodeUnknownSync(SelfDevStatus);
  const initial = decode(await (await route("GET", ""))?.json());
  expect(initial.settings).toEqual({
    enabled: false,
    projectId: null,
    autoApplyAgentChanges: true,
    autoRestartServer: true,
  });
  expect(initial.detectedProjects[0]?.path).toBe(project.path);
  expect((await route("POST", "/apply"))?.status).toBe(403);
  expect((await route("PATCH", "/settings", { projectId: "missing" }))?.status).toBe(400);
  const enabled = decode(await (await route("PATCH", "/settings", { enabled: true }))?.json());
  expect(enabled.settings.projectId).toBe(project.id);
  expect((await route("POST", "/apply", { scope: "invalid" }))?.status).toBe(400);
  expect((await route("POST", "/apply", { cwd: root }))?.status).toBe(403);
  const result = Schema.decodeUnknownSync(SelfDevApplyResult)(
    await (await route("POST", "/apply", {}))?.json(),
  );
  expect(result.appliedWeb).toBe(true);
  const active = result.status.activeBuild!;
  expect(swaps).toEqual([active.webDistDir]);
  expect(active.pendingAck).toBe(true);
  expect((await route("POST", "/ack", { generationId: "old" }))?.status).toBe(409);
  const ack = decode(
    await (await route("POST", "/ack", { generationId: active.generationId }))?.json(),
  );
  expect(ack.activeBuild?.pendingAck).toBe(false);
  expect((await route("POST", "/revert"))?.status).toBe(200);
  expect(swaps.at(-1)).toBeNull();
}, 30000);

it("rolls an unacknowledged web generation back to its acknowledged predecessor", async () => {
  app = await openSelfDev(root, { ackTimeoutMs: 100 });
  const { service, run, swaps } = app;
  await app.enable();
  const first = (await run(service.apply())).status.activeBuild!;
  await run(service.ack(first.generationId));
  await run(service.apply());
  await until(() => swaps.length === 3);
  expect(swaps.at(-1)).toBe(first.webDistDir);
  const status = await run(service.getStatus());
  expect(status.state).toBe("rolled-back");
  expect(status.activeBuild?.generationId).toBe(first.generationId);
  expect(FS.existsSync(first.webDistDir!)).toBe(true);
}, 30000);

it("promotes a verified server, restores its web assets and consumes desktop rollback markers", async () => {
  app = await openSelfDev(root);
  await app.enable();
  const states: string[] = [];
  (await app.run(EventBus)).subscribe((e) => {
    if (e.kind === "selfDev.status") states.push(e.status.state);
  });
  const result = await app.run(app.service.apply({ scope: "all" }));
  expect(result.serverRestartQueued).toBe(true);
  expect(states).toEqual(["building", "verifying", "pending-restart"]);
  const build = result.status.pendingServerBuild!;
  expect(JSON.parse(FS.readFileSync(manifest(), "utf8"))).toEqual({
    generationId: build.generationId,
    serverScript: build.serverScriptPath,
    webDistDir: build.webDistDir,
    pendingVerification: true,
  });
  await app.run(app.service.ack(build.generationId));
  const restart = (activeServerGenerationId: string | null) =>
    layer({
      activeServerGenerationId,
      builder: fixtureBuilder,
      onWebDistChange: (dir) => {
        app.swaps.push(dir);
        return true;
      },
    });
  app.swaps.length = 0;
  const active = await app.run(
    Effect.gen(function* () {
      const service = yield* SelfDevelopmentService;
      const status = yield* service.getStatus();
      yield* service.apply({ scope: "server" });
      return status;
    }).pipe(Effect.provide(restart(build.generationId))),
  );
  expect(active.pendingServerBuild).toBeNull();
  expect(active.activeBuild?.layers).toEqual(["web", "server"]);
  expect(active.activeBuild?.pendingAck).toBe(false);
  expect(app.swaps).toEqual([build.webDistDir]);
  FS.unlinkSync(manifest());
  const marker = writeFile(
    root,
    "self-dev-last-rollback.json",
    JSON.stringify({ reason: "failed to boot" }),
  );
  const rolledBack = await app.run(
    Effect.flatMap(SelfDevelopmentService, (s) => s.getStatus()).pipe(
      Effect.provide(restart(null)),
    ),
  );
  expect(rolledBack).toMatchObject({
    state: "rolled-back",
    lastError: "failed to boot",
    pendingServerBuild: null,
  });
  expect(FS.existsSync(marker)).toBe(false);
}, 30000);

it("reverts and disables both layers without changing the checkout", async () => {
  app = await openSelfDev(root);
  const { run, service, project, swaps } = app;
  await app.enable();
  const file = writeFile(project.path, "apps/web/edit.ts");
  const head = gitSync(project.path, "rev-parse", "HEAD");
  for (const disable of [false, true]) {
    await run(service.apply({ scope: "all" }));
    expect(FS.existsSync(manifest())).toBe(true);
    const status = await run(
      disable ? service.updateSettings({ enabled: false }) : service.revert(),
    );
    expect(status).toMatchObject({ activeBuild: null, pendingServerBuild: null, state: "idle" });
    expect(swaps.at(-1)).toBeNull();
    expect(FS.existsSync(manifest())).toBe(false);
  }
  expect(gitSync(project.path, "rev-parse", "HEAD")).toBe(head);
  expect(FS.readFileSync(file, "utf8")).toBe("change");
}, 30000);

it("reports native-only changes and preserves live assets when preflight fails", async () => {
  app = await openSelfDev(root, {
    builder: {
      ...fixtureBuilder,
      preflightStagedServer: async () => ({ ok: false, error: "bad backend", output: "trace" }),
    },
  });
  const { run, service, project, swaps, route } = app;
  await app.enable();
  writeFile(project.path, "crates/native.rs");
  expect(await run(service.apply())).toMatchObject({
    appliedWeb: false,
    stagedServer: false,
    nativeRebuildRequired: true,
  });
  const active = (await run(service.apply({ scope: "web" }))).status.activeBuild!;
  await run(service.ack(active.generationId));
  const failed = await route("POST", "/apply", { scope: "all" });
  expect(failed?.status).toBe(422);
  expect(await failed?.text()).toContain("bad backend");
  const status = await run(service.getStatus());
  expect(status.state).toBe("failed");
  expect(status.lastBuildOutput).toContain("trace");
  expect(status.activeBuild?.generationId).toBe(active.generationId);
  expect(swaps).toEqual([active.webDistDir]);
  expect(FS.existsSync(manifest())).toBe(false);
}, 30000);

it("rejects a concurrent apply with HTTP 409", async () => {
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  app = await openSelfDev(root, {
    builder: {
      ...fixtureBuilder,
      buildStagedWeb: async (...args) => {
        started.resolve();
        await finish.promise;
        return fixtureBuilder.buildStagedWeb(...args);
      },
    },
  });
  await app.enable();
  const first = app.route("POST", "/apply");
  await started.promise;
  const second = await app.route("POST", "/apply");
  finish.resolve();
  expect(second?.status).toBe(409);
  expect((await first)?.status).toBe(200);
}, 30000);

it("skips desktop server staging in standalone mode and rejects scope=server", async () => {
  app = await openSelfDev(root, {}, false);
  await app.enable();
  writeFile(app.project.path, "apps/server/src/change.ts");
  expect((await app.route("POST", "/apply", { scope: "server" }))?.status).toBe(400);
  const auto = await app.run(app.service.apply());
  expect(auto.appliedWeb).toBe(false);
  expect(auto.stagedServer).toBe(false);
  expect(auto.serverRestartQueued).toBe(false);
  expect(auto.status.pendingServerBuild).toBeNull();
  expect(auto.status.state).toBe("idle");
  expect(auto.summary).toContain("Scuttle Desktop");
  expect(FS.existsSync(manifest())).toBe(false);
}, 30000);
