import { Database } from "bun:sqlite";
import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { Agent, ModelSelection, ProviderConfig } from "@scuttle/contracts";
import { AgentId, ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import serverPkg from "../../package.json";
import * as ServerConfig from "../../src/config.ts";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { createAcpAdapter } from "../../src/providers/acpAdapter.ts";
import { antigravityProbeEnv } from "../../src/providers/antigravityPolicy.ts";
import { materializeProviderRuntime } from "../../src/providers/shadowHomes.ts";
import { wrapPromptForThread } from "../../src/services/agent/agentContext.ts";
import { insertAgentWithCaptain } from "../../src/services/agent/agentCaptainSync.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as ProviderService from "../../src/services/ProviderService.ts";
import { insertThreadRow } from "../../src/services/threadStore.ts";
import { removeDir } from "../support/removeDir.ts";

const writeFakeAcpScript = (dir: string, filename: string, body: string): string => {
  if (process.platform === "win32") {
    const entryPath = NodePath.join(dir, `${filename}.mjs`);
    const cmdPath = NodePath.join(dir, `${filename}.cmd`);
    NodeFS.writeFileSync(entryPath, `${body}\n`);
    NodeFS.writeFileSync(cmdPath, `@echo off\r\n"${process.execPath}" "${entryPath}" %*\r\n`);
    return cmdPath;
  }

  const scriptPath = NodePath.join(dir, filename);
  NodeFS.writeFileSync(scriptPath, `#!/usr/bin/env bun\n${body}\n`, { mode: 0o755 });
  return scriptPath;
};

describe("Antigravity ACP & runtime compliance", () => {
  const tempDirs: string[] = [];

  const makeTempDir = (prefix: string): string => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    while (tempDirs.length > 0) {
      removeDir(tempDirs.pop()!);
    }
  });

  it("preserves matching ambient credentials by authMethod and sets AGY_CLI_FORCE_FILE_TOKEN_STORAGE", () => {
    const root = makeTempDir("scuttle-agy-auth-env-");
    const userHome = NodePath.join(root, "home");
    const dataDir = NodePath.join(root, "data");
    NodeFS.mkdirSync(userHome, { recursive: true });
    const baseEnv = {
      GEMINI_API_KEY: "ambient-key",
      GOOGLE_API_KEY: "ambient-google-key",
      GOOGLE_CLOUD_PROJECT: "my-gcp-project",
      GOOGLE_CLOUD_LOCATION: "us-central1",
      GOOGLE_APPLICATION_CREDENTIALS: "/tmp/adc.json",
    };

    const apiKeyRt = materializeProviderRuntime(
      { instanceId: "agy-api", kind: "antigravity", dataDir, authMethod: "gemini-api-key" },
      { userHome, platform: "linux", baseEnv },
    );
    expect(apiKeyRt.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBe("1");
    expect(apiKeyRt.env.AGY_ACP_FORCE_FILE_STORAGE).toBe("1");
    expect(apiKeyRt.env.GEMINI_API_KEY).toBe("ambient-key");
    expect(apiKeyRt.env.GOOGLE_API_KEY).toBe("ambient-google-key");
    expect(apiKeyRt.env.GOOGLE_CLOUD_PROJECT).toBeUndefined();
    expect(apiKeyRt.env.GOOGLE_APPLICATION_CREDENTIALS).toBeUndefined();

    const gcpRt = materializeProviderRuntime(
      { instanceId: "agy-gcp", kind: "antigravity", dataDir, authMethod: "agent-platform" },
      { userHome, platform: "linux", baseEnv },
    );
    expect(gcpRt.env.GOOGLE_CLOUD_PROJECT).toBe("my-gcp-project");
    expect(gcpRt.env.GOOGLE_CLOUD_LOCATION).toBe("us-central1");
    expect(gcpRt.env.GOOGLE_APPLICATION_CREDENTIALS).toBe("/tmp/adc.json");
    expect(gcpRt.env.GEMINI_API_KEY).toBeUndefined();

    const businessRt = materializeProviderRuntime(
      { instanceId: "agy-biz", kind: "antigravity", dataDir, authMethod: "oauth-business" },
      { userHome, platform: "linux", baseEnv },
    );
    expect(businessRt.env.GOOGLE_CLOUD_PROJECT).toBe("my-gcp-project");
    expect(businessRt.env.GOOGLE_CLOUD_LOCATION).toBe("us-central1");
    expect(businessRt.env.GOOGLE_API_KEY).toBeUndefined();
    expect(businessRt.env.GOOGLE_APPLICATION_CREDENTIALS).toBeUndefined();

    const personalRt = materializeProviderRuntime(
      { instanceId: "antigravity", kind: "antigravity", dataDir },
      { userHome, platform: "linux", baseEnv },
    );
    expect(personalRt.env.GEMINI_API_KEY).toBeUndefined();
    expect(personalRt.env.GOOGLE_CLOUD_PROJECT).toBeUndefined();
    expect(personalRt.env.GEMINI_HOME).toBe(personalRt.effectiveHomePath);
    expect(personalRt.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBe("1");
    expect(personalRt.env.AGY_ACP_FORCE_FILE_STORAGE).toBe("1");
    expect(personalRt.env.AGY_CLI_DISABLE_AUTO_UPDATE).toBe("true");
    expect(personalRt.env.SSH_CONNECTION).toBe("127.0.0.1 0 127.0.0.1 0");
    expect(personalRt.env.AGY_ACP_ENABLE_OAUTH).toBeUndefined();
    expect(personalRt.extraLaunchArgs).toEqual([
      "--gemini-dir",
      personalRt.effectiveHomePath!,
      "--app-data-dir",
      "antigravity-acp",
    ]);
    expect(
      JSON.parse(NodeFS.readFileSync(NodePath.join(personalRt.authDir!, "settings.json"), "utf8")),
    ).toEqual({ auth: { type: "oauth-personal" } });

    expect(antigravityProbeEnv({ kind: "antigravity" }, {}).AGY_ACP_ENABLE_OAUTH).toBe("1");
    expect(
      antigravityProbeEnv({ kind: "antigravity", authMethod: "oauth-personal" }, {})
        .AGY_ACP_ENABLE_OAUTH,
    ).toBe("1");
    expect(
      antigravityProbeEnv({ kind: "antigravity", authMethod: "gemini-api-key" }, {})
        .AGY_ACP_ENABLE_OAUTH,
    ).toBeUndefined();
    expect(
      antigravityProbeEnv({ kind: "antigravity", authMethod: "agent-platform" }, {})
        .AGY_ACP_ENABLE_OAUTH,
    ).toBeUndefined();
    expect(
      antigravityProbeEnv({ kind: "antigravity", authMethod: "oauth-business" }, {})
        .AGY_ACP_ENABLE_OAUTH,
    ).toBeUndefined();
    expect(antigravityProbeEnv({ kind: "opencode" }, {}).AGY_ACP_ENABLE_OAUTH).toBeUndefined();
  });

  it("sends explicit ACP authenticate before session/new for gemini-api-key and forwards _meta.antigravity.systemPrompt.append", async () => {
    const dir = makeTempDir("scuttle-agy-acp-auth-");
    const logPath = NodePath.join(dir, "rpc-log.json");

    const scriptPath = writeFakeAcpScript(
      dir,
      "fake-agy",
      `
import * as NodeFS from "node:fs";
if (process.argv.includes("--version")) {
  console.log("1.5.18");
  process.exit(0);
}
const calls = [];
let authed = false;
const rl = (await import("node:readline")).createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id === undefined) return;
  calls.push({ method: msg.method, params: msg.params, enableOAuth: process.env.AGY_ACP_ENABLE_OAUTH ?? null });
  NodeFS.writeFileSync(${JSON.stringify(logPath)}, JSON.stringify(calls));
  if (msg.method === "initialize") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1 } }) + "\\n");
  } else if (msg.method === "authenticate") {
    if (process.env.FAIL_AUTH === "1") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: "Missing GEMINI_API_KEY" } }) + "\\n");
    } else {
      authed = true;
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} }) + "\\n");
    }
  } else if (msg.method === "session/resume" || msg.method === "session/load") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: "expired" } }) + "\\n");
  } else if (msg.method === "session/new") {
    if (!authed && process.env.AGY_ACP_ENABLE_OAUTH !== "1") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: "Authentication required" } }) + "\\n");
    } else {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "agy-sess-1" } }) + "\\n");
    }
  } else if (msg.method === "session/prompt") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} }) + "\\n");
  }
});
`,
    );

    const adapter = createAcpAdapter("antigravity");
    const failingProbe = await Effect.runPromise(
      adapter.probe({
        id: ProviderId.make("agy-key-fail"),
        kind: "antigravity",
        name: "Antigravity API",
        enabled: true,
        binaryPath: scriptPath,
        launchArgs: "",
        authMethod: "gemini-api-key",
        env: { FAIL_AUTH: "1" },
      }),
    );
    expect(failingProbe.status).toBe("unauthenticated");
    expect(failingProbe.message).toContain("Missing GEMINI_API_KEY");
    const probeCalls = JSON.parse(NodeFS.readFileSync(logPath, "utf8")) as Array<{
      method: string;
      params: Record<string, unknown>;
      enableOAuth: string | null;
    }>;
    expect(probeCalls.map((c) => c.method)).toEqual(["initialize", "authenticate"]);
    expect(probeCalls[0]?.enableOAuth).toBeNull();
    expect(probeCalls[0]?.params.clientInfo).toEqual({
      name: "scuttle",
      title: "Scuttle",
      version: serverPkg.version,
    });
    expect(probeCalls[1]?.params).toEqual({ methodId: "gemini-api-key" });

    const config: ProviderConfig = {
      id: ProviderId.make("agy-key-ok"),
      kind: "antigravity",
      name: "Antigravity API",
      enabled: true,
      binaryPath: scriptPath,
      launchArgs: "",
      authMethod: "gemini-api-key",
      env: { GEMINI_API_KEY: "test-key" },
    };
    await adapter.runTurn({
      config,
      cwd: dir,
      prompt: "raw user message",
      systemPromptAppend: "static context",
      model: "default",
      runtimeMode: "auto",
      interactionMode: "default",
      providerSessionId: "stale-sess",
      signal: new AbortController().signal,
      emit: () => {},
    });

    const turnCalls = JSON.parse(NodeFS.readFileSync(logPath, "utf8")) as Array<{
      method: string;
      params: Record<string, unknown>;
    }>;
    expect(turnCalls.map((c) => c.method)).toEqual([
      "initialize",
      "authenticate",
      "session/resume",
      "session/load",
      "session/new",
      "session/prompt",
    ]);
    expect(turnCalls[1]?.params).toEqual({ methodId: "gemini-api-key" });
    expect(turnCalls[2]?.params._meta).toEqual({
      antigravity: { systemPrompt: { append: "static context" } },
    });
    expect(turnCalls[4]?.params._meta).toEqual(turnCalls[2]?.params._meta);
    expect(turnCalls[5]?.params.prompt).toEqual([{ type: "text", text: "raw user message" }]);

    const { authMethod: _, ...personal } = config;
    const personalSnap = await Effect.runPromise(adapter.probe(personal));
    expect(personalSnap.status).toBe("ready");
    const personalProbe = JSON.parse(NodeFS.readFileSync(logPath, "utf8")) as Array<{
      method: string;
      enableOAuth: string | null;
    }>;
    expect(personalProbe.map((c) => c.method)).toEqual(["initialize", "session/new"]);
    expect(personalProbe[0]?.enableOAuth).toBe("1");

    await adapter.runTurn({
      config: personal,
      cwd: dir,
      prompt: "hello",
      model: "default",
      runtimeMode: "auto",
      interactionMode: "default",
      signal: new AbortController().signal,
      emit: () => {},
    });
    const personalTurn = JSON.parse(NodeFS.readFileSync(logPath, "utf8")) as Array<{
      method: string;
      params: Record<string, unknown>;
      enableOAuth: string | null;
    }>;
    expect(personalTurn[1]).toEqual({
      method: "authenticate",
      params: { methodId: "oauth-personal" },
      enableOAuth: null,
    });
  });

  it("routes Antigravity agent context to systemPromptAppend without inline REST curl instructions", () => {
    const db = new Database(":memory:");
    applyScuttleMigrations(db);
    const now = new Date().toISOString();
    const projectId = ProjectId.make("proj-agy");
    const threadId = ThreadId.make("thread-agy");
    const agentId = AgentId.make("agent-agy");
    db.prepare(
      "INSERT INTO projects (id, name, path, is_git_repo, default_branch, created_at, updated_at) VALUES (?, 'scuttle', '/tmp/scuttle', 1, 'main', ?, ?)",
    ).run(projectId, now, now);
    const sel: ModelSelection = {
      providerId: ProviderId.make("antigravity"),
      providerKind: "antigravity",
      model: "gemini-4-neon",
    };
    const thread = insertThreadRow(db, {
      id: threadId,
      projectId,
      projectName: "scuttle",
      title: "AG Agent",
      runtime: "local",
      branch: "main",
      cwd: "/tmp/scuttle",
      modelSelection: sel,
      runtimeMode: "auto",
      interactionMode: "default",
      status: { kind: "idle" },
      now,
    })!;
    const agent: Agent = {
      id: agentId,
      kind: "lead",
      projectId,
      projectName: "scuttle",
      projectPath: "/tmp/scuttle",
      name: "Builder",
      purpose: "Ship fixes",
      primaryThreadId: threadId,
      runtime: "local",
      modelSelection: sel,
      modelStack: {},
      instructionsMd: "Stay focused.",
      pinned: false,
      needsAttention: false,
      createdAt: now,
      updatedAt: now,
    };
    insertAgentWithCaptain(db, agent);

    const agyWrapped = wrapPromptForThread({
      db,
      thread,
      userPrompt: "fix the build",
      apiBaseUrl: "http://127.0.0.1:4310",
      providerKind: "antigravity",
    });
    expect(agyWrapped.prompt).toEndWith("\n\nfix the build");
    expect(agyWrapped.prompt).toContain("<scuttle_checkout>");
    expect(agyWrapped.prompt).toContain("<scuttle_pinned_invariants>");
    expect(agyWrapped.systemPromptAppend).not.toContain("<scuttle_checkout>");
    expect(agyWrapped.systemPromptAppend).toContain("<scuttle_agent_context>");
    expect(agyWrapped.systemPromptAppend).toContain("Stay focused.");
    expect(agyWrapped.systemPromptAppend).not.toContain("Scuttle Agent REST Bridge");
    expect(agyWrapped.systemPromptAppend).not.toContain("curl -sS");

    const claudeWrapped = wrapPromptForThread({
      db,
      thread,
      userPrompt: "fix the build",
      apiBaseUrl: "http://127.0.0.1:4310",
      providerKind: "claude",
    });
    expect(claudeWrapped.systemPromptAppend).toBeUndefined();
    expect(claudeWrapped.prompt).toContain("<scuttle_agent_context>");
    expect(claudeWrapped.prompt).toContain("Scuttle Agent REST Bridge");
    db.close();
  });

  it("persists authMethod in ProviderService across createInstance and updateConfig", async () => {
    const configLayer = ServerConfig.layer({ dbPath: ":memory:", seedCwdProject: false });
    const sqliteLayer = Sqlite.layer.pipe(Layer.provide(configLayer));
    const eventBusLayer = EventBus.layer;
    const providerLayer = ProviderService.layer.pipe(
      Layer.provide(configLayer),
      Layer.provide(sqliteLayer),
      Layer.provide(eventBusLayer),
    );
    const layer = Layer.mergeAll(sqliteLayer, providerLayer);

    await Effect.runPromise(
      Effect.gen(function* () {
        const providers = yield* ProviderService.ProviderService;
        const updated = yield* providers.updateConfig(ProviderId.make("antigravity"), {
          enabled: false,
          authMethod: "gemini-api-key",
        });
        expect(updated.authMethod).toBe("gemini-api-key");
        const reloaded = yield* providers.getConfig(ProviderId.make("antigravity"));
        expect(reloaded.authMethod).toBe("gemini-api-key");

        const created = yield* providers.createInstance({
          kind: "antigravity",
          name: "Antigravity Vertex",
          binaryPath: "/nonexistent/agy",
          authMethod: "agent-platform",
        });
        expect(created.authMethod).toBe("agent-platform");
        const reloadedCreated = yield* providers.getConfig(created.id);
        expect(reloadedCreated.authMethod).toBe("agent-platform");

        const cleared = yield* providers.updateConfig(ProviderId.make("antigravity"), {
          enabled: false,
          authMethod: null,
        });
        expect(cleared.authMethod).toBeUndefined();
      }).pipe(Effect.provide(layer)),
    );
  });
});
