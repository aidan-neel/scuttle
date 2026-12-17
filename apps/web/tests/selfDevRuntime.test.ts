import { describe, expect, test } from "bun:test";
import type { SelfDevActiveBuild, SelfDevStatus } from "@scuttle/contracts";
import { ALL_SECTIONS, SETTINGS_GROUPS, sectionById } from "@/components/settings/sections.ts";
import {
  decideSelfDevReload,
  hasRunningAgentTurn,
  pendingBackendRestartGeneration,
  shouldAckActiveBuild,
} from "@/lib/selfDevRuntimeLogic.ts";

const makeBuild = (overrides: Partial<SelfDevActiveBuild> = {}): SelfDevActiveBuild => ({
  generationId: "gen-1",
  sourcePath: "/repo",
  branch: "feat/live",
  headSha: "abcdef1234567890",
  dirty: false,
  threadId: null,
  appliedAt: "2026-01-01T00:00:00.000Z",
  webDistDir: "/repo/apps/web/dist",
  webBuildId: "web-1",
  serverScriptPath: null,
  layers: ["web"],
  pendingAck: false,
  ...overrides,
});

const buildWithoutWeb = (): SelfDevActiveBuild =>
  makeBuild({ webBuildId: null, webDistDir: null, layers: ["server"] });

const makeStatus = (overrides: Partial<SelfDevStatus> = {}): SelfDevStatus => ({
  settings: {
    enabled: true,
    projectId: null,
    autoApplyAgentChanges: false,
    autoRestartServer: true,
  },
  detectedProjects: [],
  state: "idle",
  activeBuild: null,
  pendingServerBuild: null,
  nativeRebuildRequired: false,
  nativeChangedFiles: [],
  lastError: null,
  lastBuildOutput: null,
  lastAttemptAt: null,
  runtimeMode: "desktop",
  canLiveSwapWeb: true,
  canLiveRestartServer: true,
  ...overrides,
});

describe("decideSelfDevReload", () => {
  test("reloads once when a newer web build is staged", () => {
    const decision = decideSelfDevReload({
      status: makeStatus({
        activeBuild: makeBuild({ generationId: "gen-2", webBuildId: "web-2" }),
      }),
      webBuildId: "web-1",
      reloadedGenerationId: null,
      liveLoaded: false,
    });

    expect(decision).toEqual({ kind: "reload-live", generationId: "gen-2" });
  });

  test("does not reload again for the same generation", () => {
    const decision = decideSelfDevReload({
      status: makeStatus({
        activeBuild: makeBuild({ generationId: "gen-2", webBuildId: "web-2" }),
      }),
      webBuildId: "web-1",
      reloadedGenerationId: "gen-2",
      liveLoaded: true,
    });

    expect(decision).toEqual({ kind: "none" });
  });

  test("does not reload when the staged build matches the loaded bundle", () => {
    const decision = decideSelfDevReload({
      status: makeStatus({ activeBuild: makeBuild({ webBuildId: "web-1" }) }),
      webBuildId: "web-1",
      reloadedGenerationId: null,
      liveLoaded: false,
    });

    expect(decision).toEqual({ kind: "none" });
  });

  test("never reloads in Vite dev mode", () => {
    const decision = decideSelfDevReload({
      status: makeStatus({ activeBuild: makeBuild({ webBuildId: "web-2" }) }),
      webBuildId: "dev",
      reloadedGenerationId: null,
      liveLoaded: false,
    });

    expect(decision).toEqual({ kind: "none" });
  });

  test("restores the baseline once after a live build returns to baseline", () => {
    expect(
      decideSelfDevReload({
        status: makeStatus({ activeBuild: null }),
        webBuildId: "web-1",
        reloadedGenerationId: "gen-1",
        liveLoaded: true,
      }),
    ).toEqual({ kind: "reload-baseline" });

    expect(
      decideSelfDevReload({
        status: makeStatus({ activeBuild: null }),
        webBuildId: "web-1",
        reloadedGenerationId: "gen-1",
        liveLoaded: false,
      }),
    ).toEqual({ kind: "none" });
  });

  test("skips server-only builds on baseline and reloads baseline when reverting from a live web build", () => {
    expect(
      decideSelfDevReload({
        status: makeStatus({ activeBuild: buildWithoutWeb() }),
        webBuildId: "web-1",
        reloadedGenerationId: null,
        liveLoaded: false,
      }),
    ).toEqual({ kind: "none" });

    expect(
      decideSelfDevReload({
        status: makeStatus({ activeBuild: buildWithoutWeb() }),
        webBuildId: "web-1",
        reloadedGenerationId: "gen-1",
        liveLoaded: true,
      }),
    ).toEqual({ kind: "reload-baseline" });
  });
});

describe("shouldAckActiveBuild", () => {
  test("acknowledges a pending build loaded by the current bundle", () => {
    expect(
      shouldAckActiveBuild({
        status: makeStatus({ activeBuild: makeBuild({ pendingAck: true }) }),
        webBuildId: "web-1",
        ackedGenerationId: null,
      }),
    ).toBe("gen-1");
  });

  test("acknowledges a pending build from Vite dev mode", () => {
    expect(
      shouldAckActiveBuild({
        status: makeStatus({ activeBuild: makeBuild({ pendingAck: true }) }),
        webBuildId: "dev",
        ackedGenerationId: null,
      }),
    ).toBe("gen-1");
  });

  test("waits for the matching bundle and acknowledges each generation once", () => {
    const status = makeStatus({ activeBuild: makeBuild({ pendingAck: true }) });

    expect(
      shouldAckActiveBuild({
        status,
        webBuildId: "web-old",
        ackedGenerationId: null,
      }),
    ).toBeNull();
    expect(
      shouldAckActiveBuild({
        status,
        webBuildId: "web-1",
        ackedGenerationId: "gen-1",
      }),
    ).toBeNull();
  });

  test("ignores settled or server-only builds", () => {
    expect(
      shouldAckActiveBuild({
        status: makeStatus({ activeBuild: makeBuild({ pendingAck: false }) }),
        webBuildId: "web-1",
        ackedGenerationId: null,
      }),
    ).toBeNull();
    expect(
      shouldAckActiveBuild({
        status: makeStatus({ activeBuild: buildWithoutWeb() }),
        webBuildId: "web-1",
        ackedGenerationId: null,
      }),
    ).toBeNull();
  });
});

describe("pendingBackendRestartGeneration", () => {
  const pending = buildWithoutWeb();

  test("allows auto-restart once turns finish for a pending server build", () => {
    expect(
      pendingBackendRestartGeneration({
        status: makeStatus({ state: "pending-restart", pendingServerBuild: pending }),
        hasRunningTurns: false,
        canRestartBackend: true,
        attemptedGenerationId: null,
      }),
    ).toBe("gen-1");
  });

  test("does not auto-restart while another build or verification is running", () => {
    expect(
      pendingBackendRestartGeneration({
        status: makeStatus({ state: "building", pendingServerBuild: pending }),
        hasRunningTurns: false,
        canRestartBackend: true,
        attemptedGenerationId: null,
      }),
    ).toBeNull();
    expect(
      pendingBackendRestartGeneration({
        status: makeStatus({ state: "verifying", pendingServerBuild: pending }),
        hasRunningTurns: false,
        canRestartBackend: true,
        attemptedGenerationId: null,
      }),
    ).toBeNull();
    expect(
      pendingBackendRestartGeneration({
        status: makeStatus({
          state: "pending-restart",
          pendingServerBuild: pending,
          canLiveRestartServer: false,
        }),
        hasRunningTurns: false,
        canRestartBackend: true,
        attemptedGenerationId: null,
      }),
    ).toBeNull();
  });

  test("waits while an agent turn is running", () => {
    expect(
      pendingBackendRestartGeneration({
        status: makeStatus({ state: "pending-restart", pendingServerBuild: pending }),
        hasRunningTurns: true,
        canRestartBackend: true,
        attemptedGenerationId: null,
      }),
    ).toBeNull();
    expect(hasRunningAgentTurn([{ status: { kind: "running" } }])).toBe(true);
    expect(hasRunningAgentTurn([{ status: { kind: "idle" } }])).toBe(false);
  });

  test("requires the setting, desktop restart support and one attempt per generation", () => {
    const disabled = makeStatus({
      state: "pending-restart",
      pendingServerBuild: pending,
      settings: {
        enabled: true,
        projectId: null,
        autoApplyAgentChanges: false,
        autoRestartServer: false,
      },
    });

    expect(
      pendingBackendRestartGeneration({
        status: disabled,
        hasRunningTurns: false,
        canRestartBackend: true,
        attemptedGenerationId: null,
      }),
    ).toBeNull();
    expect(
      pendingBackendRestartGeneration({
        status: makeStatus({ state: "pending-restart", pendingServerBuild: pending }),
        hasRunningTurns: false,
        canRestartBackend: false,
        attemptedGenerationId: null,
      }),
    ).toBeNull();
    expect(
      pendingBackendRestartGeneration({
        status: makeStatus({ state: "pending-restart", pendingServerBuild: pending }),
        hasRunningTurns: false,
        canRestartBackend: true,
        attemptedGenerationId: "gen-1",
      }),
    ).toBeNull();
  });
});

describe("settings catalog", () => {
  test("lists the Developer section under System", () => {
    const developer = sectionById("developer");

    expect(ALL_SECTIONS.map((section) => section.id)).toContain("developer");
    expect(developer.label).toBe("Developer");
    expect(developer.keywords).toContain("self-dev");
    expect(developer.keywords).toContain("restore");

    const system = SETTINGS_GROUPS.find((group) => group.label === "System");
    expect(system?.sections.map((section) => section.id)).toContain("developer");
  });
});
