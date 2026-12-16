import { describe, expect, it } from "bun:test";
import {
  formatResolvedModelTiers,
  MODEL_TIER_SIZES,
  type ModelSelection,
  resolveEffectiveModelTiers,
  resolveModelForRole,
} from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { Database } from "bun:sqlite";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { resolveRoleModel } from "../../src/services/agent/roleModels.ts";
import {
  readScopedModelTierConfigs,
  writeModelStackEnabled,
  writeModelTierScope,
} from "../../src/services/ModelTierService.ts";

const NANO: ModelSelection = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "claude-haiku-5-5",
  effort: "low",
};

const open = () => {
  const db = new Database(":memory:");
  applyScuttleMigrations(db);
  return db;
};

describe("a model stack with nothing configured", () => {
  it("stores no tier and no seat on a fresh database", () => {
    const db = open();
    expect(readScopedModelTierConfigs(db)).toEqual({
      enabled: false,
      global: {},
      projects: {},
      agents: {},
    });
    expect(db.query("SELECT 1 FROM model_tier_configs").all()).toEqual([]);
    db.close();
  });

  it("resolves every tier as unset once the stack is on", () => {
    const db = open();
    writeModelStackEnabled(db, true);
    const tiers = resolveEffectiveModelTiers(readScopedModelTierConfigs(db), {
      projectId: "p",
      agentId: "a",
    });

    expect(tiers.enabled).toBe(true);
    for (const size of MODEL_TIER_SIZES) expect(tiers.sizes[size]).toEqual({ kind: "unset" });
    expect(tiers.panel).toEqual({ kind: "unset" });
    expect(tiers.council).toEqual({ kind: "unset" });
    expect(resolveModelForRole(tiers, "review")).toBeUndefined();
    expect(resolveRoleModel(tiers, null, "medium")).toBeUndefined();
    expect(formatResolvedModelTiers(tiers)).toContain("panel: not set (0 seats)");
    expect(formatResolvedModelTiers(tiers)).not.toContain("models.md");
    db.close();
  });

  it("still resolves a tier the user saved explicitly, at the scope that holds it", () => {
    const db = open();
    writeModelStackEnabled(db, true);
    writeModelTierScope(db, { kind: "global" }, { medium: NANO, panel: [NANO] });
    const tiers = resolveEffectiveModelTiers(readScopedModelTierConfigs(db));

    expect(tiers.sizes.medium).toEqual({ kind: "set", value: NANO, source: "global" });
    expect(tiers.sizes.high).toEqual({ kind: "unset" });
    expect(tiers.sizes.ultra).toEqual({ kind: "unset" });
    expect(tiers.panel).toEqual({ kind: "set", value: [NANO], source: "global" });
    expect(tiers.council).toEqual({ kind: "unset" });
    db.close();
  });
});
