import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { resolveEffectiveModelTiers } from "@scuttle/contracts";
import { AgentId, ProjectId, ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { defaultServerConfig } from "../../src/config.ts";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { makeAppLayer } from "../../src/server.ts";
import { resolveRoleModel } from "../../src/services/agent/roleModels.ts";
import { registerAstackModelsFallback } from "../../src/services/astackModelsFallback.ts";
import * as ModelTierService from "../../src/services/ModelTierService.ts";
import {
  readScopedModelTierConfigs,
  writeModelStackEnabled,
  writeModelTierScope,
} from "../../src/services/ModelTierService.ts";

const sel = (model: string) => ({
  providerId: ProviderId.make("claude"),
  providerKind: "claude" as const,
  model,
});

describe("astack models.md fallback", () => {
  let root: string;
  let db: Database;
  let path: string;

  beforeEach(() => {
    root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-astack-"));
    path = NodePath.join(root, "models.md");
    db = new Database(":memory:");
    applyScuttleMigrations(db);
    writeModelStackEnabled(db, true);
    const insert = db.prepare(
      "INSERT INTO provider_configs (id, kind, name, created_at, updated_at) VALUES (?, ?, ?, '', '')",
    );
    for (const id of ["claude", "codex"]) insert.run(id, id, id);
  });

  afterEach(() => {
    db.close();
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  const write = (body: string) => NodeFS.writeFileSync(path, `## t3-code\n${body}`);
  const register = (isAvailable = (_provider: { readonly id: string }) => true) =>
    registerAstackModelsFallback(db, { path, isAvailable });

  it("fills only what no database scope sets, with agent, project and global winning in order", () => {
    write(
      ["nano", "small", "medium", "large"].map((s) => `${s}: claudeAgent/file-${s}`).join("\n"),
    );
    register();
    const projectId = ProjectId.make("p");
    const agentId = AgentId.make("a");
    writeModelTierScope(
      db,
      { kind: "global" },
      { small: sel("g"), medium: sel("g"), large: sel("g") },
    );
    writeModelTierScope(db, { kind: "project", projectId }, { medium: sel("p"), large: sel("p") });
    writeModelTierScope(db, { kind: "agent", agentId }, { large: sel("a") });

    const { sizes } = resolveEffectiveModelTiers(readScopedModelTierConfigs(db), {
      projectId,
      agentId,
    });
    expect(
      [sizes.nano, sizes.small, sizes.medium, sizes.large].map((s) => [s.value?.model, s.source]),
    ).toEqual([
      ["file-nano", "astack"],
      ["g", "global"],
      ["p", "project"],
      ["a", "agent"],
    ]);
  });

  it("stays out of the editable global scope, so saving settings never copies the file", () => {
    write("nano: claudeAgent/file-nano");
    register();
    const saved = writeModelTierScope(db, { kind: "global" }, { small: sel("g") });
    expect(saved.global).toEqual({ small: sel("g") });
    expect(saved.astack).toEqual({ nano: sel("file-nano") });
  });

  it("gives way to an agent's own role model and to database tiers a role falls back on", () => {
    write("nano: claudeAgent/file-nano\npanel: claudeAgent/file-panel");
    register();
    writeModelTierScope(db, { kind: "global" }, { small: sel("g"), large: sel("g-large") });
    const tiers = resolveEffectiveModelTiers(readScopedModelTierConfigs(db));
    expect(resolveRoleModel(tiers, { modelStack: { nano: sel("own") } }, "nano")).toEqual({
      model: sel("own"),
      source: "agent-profile",
    });
    expect(resolveRoleModel(tiers, null, "nano")?.source).toBe("astack");
    expect(resolveRoleModel(tiers, null, "fast")?.model.model).toBe("g");
    expect(resolveRoleModel(tiers, null, "review")?.model.model).toBe("g-large");
  });

  it("skips providers that are not installed and picks up edits to the file", () => {
    write("nano: codex/file-nano\nsmall: claudeAgent/file-small");
    register((provider) => provider.id !== "codex");
    expect(readScopedModelTierConfigs(db).astack).toEqual({ small: sel("file-small") });
    write("small: claudeAgent/edited");
    expect(readScopedModelTierConfigs(db).astack).toEqual({ small: sel("edited") });
  });

  it("is absent when no path is registered, and when the file is missing or oversized", () => {
    write("nano: claudeAgent/file-nano");
    expect(readScopedModelTierConfigs(db).astack).toBeUndefined();
    register();
    expect(readScopedModelTierConfigs(db).astack).toBeDefined();
    NodeFS.appendFileSync(path, "x".repeat(300 * 1024));
    expect(readScopedModelTierConfigs(db).astack).toBeUndefined();
    NodeFS.rmSync(path);
    expect(readScopedModelTierConfigs(db).astack).toBeUndefined();
  });

  it("reaches the model tier service through the server config", async () => {
    write("nano: claudeAgent/file-nano");
    const runtime = ManagedRuntime.make(
      makeAppLayer({
        dbPath: ":memory:",
        dataDir: root,
        seedCwdProject: false,
        astackModelsPath: path,
      }),
    );
    try {
      const nano = await runtime.runPromise(
        Effect.gen(function* () {
          const { db: serverDb } = yield* Sqlite.SqliteDatabase;
          serverDb
            .query("UPDATE provider_configs SET binary_path = ? WHERE id = 'claude'")
            .run(process.execPath);
          const tiers = yield* ModelTierService.ModelTierService;
          yield* tiers.setEnabled(true);
          return (yield* tiers.resolveFor()).sizes.nano;
        }),
      );
      expect(nano).toEqual({ value: sel("file-nano"), source: "astack" });
    } finally {
      await runtime.dispose();
    }
  });

  it("stays off unless an entrypoint passes a path, so tests never read the real file", () => {
    expect(defaultServerConfig({ dbPath: ":memory:" }).astackModelsPath).toBeUndefined();
  });
});
