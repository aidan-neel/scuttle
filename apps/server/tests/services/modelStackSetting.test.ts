import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { resolveEffectiveModelTiers } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { resolveRoleModel } from "../../src/services/agent/roleModels.ts";
import {
  readModelStackEnabled,
  readScopedModelTierConfigs,
  writeModelStackEnabled,
  writeModelTierScope,
} from "../../src/services/ModelTierService.ts";
import { removeDir } from "../support/removeDir.ts";

const NANO = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude" as const,
  model: "claude-haiku-5-5",
};

describe("model stack setting", () => {
  let root: string;
  let dbPath: string;

  beforeEach(() => {
    root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-stack-"));
    dbPath = NodePath.join(root, "scuttle.db");
  });

  afterEach(() => removeDir(root));

  const open = () => {
    const db = new Database(dbPath);
    applyScuttleMigrations(db);
    return db;
  };

  it("defaults to off on a fresh database", () => {
    const db = open();
    expect(readModelStackEnabled(db)).toBe(false);
    expect(readScopedModelTierConfigs(db).enabled).toBe(false);
    db.close();
  });

  it("defaults to off on an existing database that already stored tiers", () => {
    const before = open();
    writeModelTierScope(before, { kind: "global" }, { nano: NANO });
    before.close();

    const after = open();
    const configs = readScopedModelTierConfigs(after);
    expect(configs.enabled).toBe(false);
    expect(configs.global).toEqual({ medium: NANO });
    after.close();
  });

  it("keeps an opt-in across restarts", () => {
    const before = open();
    writeModelStackEnabled(before, true);
    before.close();

    const after = open();
    expect(readModelStackEnabled(after)).toBe(true);
    after.close();
  });

  it("resolves no tier or bot profile model while off, and the stored tier once on", () => {
    const db = open();
    writeModelTierScope(db, { kind: "global" }, { medium: NANO, panel: [NANO, NANO] });
    const agent = { modelStack: { high: NANO } };

    const off = resolveEffectiveModelTiers(readScopedModelTierConfigs(db));
    expect(off.sizes.medium).toEqual({ kind: "unset" });
    expect(off.panel).toEqual({ kind: "unset" });
    expect(resolveRoleModel(off, agent, "medium")).toBeUndefined();
    expect(resolveRoleModel(off, agent, "high")).toBeUndefined();

    writeModelStackEnabled(db, true);
    const on = resolveEffectiveModelTiers(readScopedModelTierConfigs(db));
    expect(resolveRoleModel(on, agent, "medium")).toEqual({ model: NANO, source: "global" });
    expect(resolveRoleModel(on, agent, "high")).toEqual({ model: NANO, source: "agent-profile" });
    db.close();
  });
});
