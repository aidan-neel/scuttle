import { describe, expect, it } from "bun:test";
import { ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import {
  SelfDevApplyInput,
  SelfDevApplyResult,
  SelfDevStatus,
  SelfDevStatusEvent,
  ServerPushEvent,
  UpdateSelfDevSettingsInput,
} from "../src/index.ts";

const decodeStatus = Schema.decodeUnknownSync(SelfDevStatus);
const decodeApplyResult = Schema.decodeUnknownSync(SelfDevApplyResult);
const decodeSettingsPatch = Schema.decodeUnknownSync(UpdateSelfDevSettingsInput);
const decodeApplyInput = Schema.decodeUnknownSync(SelfDevApplyInput);
const decodeStatusEvent = Schema.decodeUnknownSync(SelfDevStatusEvent);
const decodePushEvent = Schema.decodeUnknownSync(ServerPushEvent);

const SETTINGS = {
  enabled: true,
  projectId: "proj-1",
  autoApplyAgentChanges: true,
  autoRestartServer: false,
};

const DETECTED_PROJECT = {
  projectId: "proj-1",
  name: "scuttle",
  path: "/repo",
  gitCommonDir: "/repo/.git",
};

const ACTIVE_BUILD = {
  generationId: "gen-1",
  sourcePath: "/repo",
  branch: "feat/self-development",
  headSha: "abc123",
  dirty: false,
  threadId: "thr-1",
  appliedAt: "2026-12-16T00:00:00.000Z",
  webDistDir: "/repo/apps/web/dist",
  webBuildId: "web-1",
  serverScriptPath: "/repo/server/server.mjs",
  layers: ["web", "server"],
  pendingAck: false,
};

const STATUS = {
  settings: SETTINGS,
  detectedProjects: [DETECTED_PROJECT],
  state: "applied",
  activeBuild: ACTIVE_BUILD,
  pendingServerBuild: null,
  nativeRebuildRequired: false,
  nativeChangedFiles: [],
  lastError: null,
  lastBuildOutput: "built",
  lastAttemptAt: "2026-12-16T00:00:00.000Z",
  runtimeMode: "desktop",
  canLiveSwapWeb: true,
  canLiveRestartServer: true,
};

describe("SelfDevStatus", () => {
  it("decodes a complete status with an active build", () => {
    const status = decodeStatus(STATUS);

    expect(status.state).toBe("applied");
    expect(status.activeBuild?.layers).toEqual(["web", "server"]);
    expect(String(status.settings.projectId)).toBe("proj-1");
  });

  it("allows null active builds and project settings", () => {
    const status = decodeStatus({
      ...STATUS,
      settings: { ...SETTINGS, projectId: null },
      activeBuild: null,
      pendingServerBuild: null,
      runtimeMode: "standalone",
    });

    expect(status.activeBuild).toBeNull();
    expect(status.settings.projectId).toBeNull();
  });

  it("rejects an unknown build state", () => {
    expect(() => decodeStatus({ ...STATUS, state: "exploded" })).toThrow();
  });

  it("rejects an unknown runtime mode", () => {
    expect(() => decodeStatus({ ...STATUS, runtimeMode: "browser" })).toThrow();
  });
});

describe("UpdateSelfDevSettingsInput", () => {
  it("accepts partial updates and explicit null project", () => {
    expect(decodeSettingsPatch({})).toEqual({});
    expect(decodeSettingsPatch({ projectId: null })).toEqual({ projectId: null });
    expect(decodeSettingsPatch({ enabled: false, autoRestartServer: true })).toEqual({
      enabled: false,
      autoRestartServer: true,
    });
  });

  it("rejects a non-boolean enabled flag", () => {
    expect(() => decodeSettingsPatch({ enabled: "yes" })).toThrow();
  });
});

describe("SelfDevApplyInput", () => {
  it("accepts empty input and all optional fields", () => {
    expect(decodeApplyInput({})).toEqual({});
    const threadId = ThreadId.make("thr-1");
    expect(decodeApplyInput({ cwd: "/repo", threadId, scope: "server" })).toEqual({
      cwd: "/repo",
      threadId,
      scope: "server",
    });
  });

  it("rejects an unknown scope", () => {
    expect(() => decodeApplyInput({ scope: "native" })).toThrow();
  });
});

describe("SelfDevApplyResult", () => {
  it("decodes changed areas and flags", () => {
    const result = decodeApplyResult({
      status: STATUS,
      appliedWeb: true,
      stagedServer: true,
      serverRestartQueued: false,
      nativeRebuildRequired: true,
      changedAreas: ["web", "server", "native"],
      summary: "Applied web and staged server",
    });

    expect(result.changedAreas).toEqual(["web", "server", "native"]);
    expect(result.status.settings.enabled).toBe(true);
  });
});

describe("SelfDevStatusEvent", () => {
  it("decodes as a server push event", () => {
    const event = { kind: "selfDev.status", status: STATUS };

    expect(decodeStatusEvent(event).status.state).toBe("applied");
    expect(decodePushEvent(event).kind).toBe("selfDev.status");
  });
});
