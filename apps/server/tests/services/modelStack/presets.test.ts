import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import {
  type ModelStackPresetId,
  type ModelStackPresetPreview,
  type ProviderSnapshot,
  type ProviderUsageLimitSnapshot,
  reviewVendor,
} from "@scuttle/contracts";
import { applyScuttleMigrations } from "../../../src/persistence/migrations.ts";
import {
  readModelStackEnabled,
  readScopedModelTierConfigs,
  writeModelStackEnabled,
  writeModelTierScope,
} from "../../../src/services/ModelTierService.ts";
import { policyLines } from "../../../src/services/modelStack/policyText.ts";
import { buildModelStackPresets } from "../../../src/services/modelStack/presets.ts";
import {
  readAppliedPreset,
  readModelStackPolicy,
  restoreBeforePreset,
  writePreset,
} from "../../../src/services/modelStack/presetStore.ts";
import { accountLimits, accountSnapshot } from "../../support/providerSnapshots.ts";

const claude = accountSnapshot("claude", "claude");
const claudeWork = accountSnapshot("claude-work", "claude");
const codex = accountSnapshot("codex-1", "codex");
const muse = accountSnapshot("muse", "muse");

const preset = (
  id: ModelStackPresetId,
  providers: ReadonlyArray<ProviderSnapshot>,
  limits: ReadonlyArray<ProviderUsageLimitSnapshot> = [],
): ModelStackPresetPreview => {
  const found = buildModelStackPresets(providers, limits).find((entry) => entry.id === id);
  if (!found) throw new Error(`No ${id} preset.`);
  return found;
};

const vendors = (seats: ReadonlyArray<{ readonly providerKind: string; readonly model: string }>) =>
  seats.map((seat) => seat.providerKind);

describe("buildModelStackPresets", () => {
  it("offers nothing without a ready account", () => {
    expect(buildModelStackPresets([], [])).toEqual([]);
    expect(buildModelStackPresets([{ ...claude, enabled: false }], [])).toEqual([]);
  });

  it("leads Best Quality with a frontier model and reviews it from another vendor", () => {
    const { config } = preset("best-quality", [codex, claude, muse]);
    expect(config.high).toMatchObject({ providerId: "claude", model: "claude-opus-5-6" });
    expect(config.ultra).toMatchObject({ model: "claude-fable-5-2" });
    expect(config.panel?.[0]).toMatchObject({ providerId: "codex-1", model: "gpt-6.3-astra" });
    expect(new Set((config.panel ?? []).map(reviewVendor)).size).toBe(config.panel?.length ?? 0);
  });

  it("never asks for more than high effort", () => {
    const efforts = buildModelStackPresets([claude, codex, muse], []).flatMap(({ config }) =>
      [config.medium, config.high, config.ultra, ...(config.panel ?? [])].map(
        (seat) => seat?.effort,
      ),
    );
    expect(new Set(efforts)).toEqual(new Set(["high"]));
  });

  it("starts Fast & Cheap on the cheapest worker and climbs after failed checks", () => {
    const { config, policy } = preset("fast-cheap", [claude, codex, muse]);
    expect(config.medium).toMatchObject({ providerId: "muse" });
    expect(config.high).toMatchObject({ model: "claude-sonnet-5-6" });
    expect(config.panel).toBeUndefined();
    expect(policy.escalateOnFailedChecks).toBe(true);
  });

  it("spreads Stretch My Quotas over separate accounts, roomiest first", () => {
    const { config, quotaPools } = preset(
      "stretch-quotas",
      [claude, claudeWork, codex],
      [
        accountLimits(claude, { session: 80, weekly: 70 }),
        accountLimits(claudeWork, { session: 5, weekly: 10 }),
        accountLimits(codex, { session: 30, weekly: 40 }),
      ],
    );
    expect(quotaPools).toBe(3);
    expect(config.high).toMatchObject({ providerId: "claude-work" });
    expect(config.medium).toMatchObject({ providerId: "codex-1", model: "gpt-6.3-luna" });
    expect(config.ultra).toMatchObject({ providerId: "claude" });
  });

  it("counts two entries on one login as one quota", () => {
    const alias = accountSnapshot("claude-alias", "claude", { homePath: "/accounts/claude" });
    expect(preset("stretch-quotas", [claude, alias]).quotaPools).toBe(1);
  });

  it("fills seats from Antigravity only when nothing else is connected", () => {
    const antigravity = accountSnapshot("antigravity", "antigravity");
    const mixed = preset("best-quality", [antigravity, claude]).config;
    expect(vendors([mixed.medium, mixed.high, mixed.ultra].flatMap((seat) => seat ?? []))).toEqual([
      "claude",
      "claude",
      "claude",
    ]);
    expect(preset("best-quality", [antigravity]).config.high).toMatchObject({
      model: "gemini-4-carbon",
    });
  });
});

describe("applying a preset", () => {
  const open = () => {
    const db = new Database(":memory:");
    applyScuttleMigrations(db);
    return db;
  };
  const mine = {
    providerId: claude.id,
    providerKind: "claude",
    model: "claude-haiku-5-5",
  } as const;

  it("turns the stack on, keeps custom roles and restores the setup it replaced", () => {
    const db = open();
    const customRoles = [
      { key: "custom:docs", name: "Docs", description: "Writes docs", selection: mine },
    ];
    writeModelTierScope(db, { kind: "global" }, { medium: mine, customRoles });
    writeModelStackEnabled(db, false);
    const before = readScopedModelTierConfigs(db);

    const { id, config } = preset("best-quality", [claude, codex]);
    const applied = writePreset(db, id, config);
    expect(applied.enabled).toBe(true);
    expect(applied.global.high).toEqual(config.high);
    expect(applied.global.customRoles).toHaveLength(1);
    expect(readAppliedPreset(db)).toEqual({ id, edited: false });

    const second = preset("fast-cheap", [claude, codex]);
    writePreset(db, second.id, second.config);
    expect(restoreBeforePreset(db)).toEqual(before);
    expect(readAppliedPreset(db)).toBeNull();
    db.close();
  });

  it("notices edits made after it was applied", () => {
    const db = open();
    const { id, config } = preset("best-quality", [claude, codex]);
    writePreset(db, id, config);
    writeModelTierScope(db, { kind: "global" }, { ...config, medium: mine });
    expect(readAppliedPreset(db)).toEqual({ id, edited: true });
    db.close();
  });

  it("puts its policy in charge only while the stack is on", () => {
    const db = open();
    expect(readModelStackPolicy(db)).toBeNull();
    const { id, config } = preset("fast-cheap", [claude, codex]);
    writePreset(db, id, config);
    expect(readModelStackPolicy(db)?.escalateOnFailedChecks).toBe(true);
    expect(policyLines(db).length).toBeGreaterThan(0);

    writeModelStackEnabled(db, false);
    expect(readModelStackEnabled(db)).toBe(false);
    expect(readModelStackPolicy(db)).toBeNull();
    expect(policyLines(db)).toEqual([]);
    db.close();
  });
});
