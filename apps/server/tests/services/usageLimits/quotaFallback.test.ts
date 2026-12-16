import { describe, expect, it } from "bun:test";
import {
  type ModelSelection,
  type ProviderUsageLimitSnapshot,
  resolveEffectiveModelTiers,
  type UsageLimitWindow,
} from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import { makeLimitWindow } from "../../../src/services/usage/limits/limitWindows.ts";
import {
  fallbackSizes,
  pickQuotaAwareSeat,
} from "../../../src/services/usage/limits/quotaFallback.ts";

const claudeOpus: ModelSelection = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "claude-opus-5-5",
};
const claudeSonnet: ModelSelection = { ...claudeOpus, model: "claude-sonnet-5-5" };
const codex: ModelSelection = {
  providerId: ProviderId.make("codex"),
  providerKind: "codex",
  model: "gpt-5.5",
};

const tiers = resolveEffectiveModelTiers({
  enabled: true,
  global: { medium: claudeSonnet, high: claudeOpus, ultra: codex },
  projects: {},
  agents: {},
});

const limits = (
  providerId: string,
  windows: ReadonlyArray<UsageLimitWindow>,
): ProviderUsageLimitSnapshot => ({
  providerId: ProviderId.make(providerId),
  providerKind: providerId === "codex" ? "codex" : "claude",
  providerName: providerId,
  status: "ok",
  source: "probe",
  windows,
  updatedAt: "2026-12-07T18:00:00.000Z",
});

const used = (usedPercent: number, models?: ReadonlyArray<string>) =>
  makeLimitWindow({
    id: models ? `scoped-${usedPercent}` : `w-${usedPercent}`,
    usedPercent,
    windowMinutes: 300,
    resetsAt: "2026-12-07T20:00:00.000Z",
    models,
  });

describe("pickQuotaAwareSeat", () => {
  it("keeps the configured seat while its provider has quota", () => {
    const decision = pickQuotaAwareSeat({
      tiers,
      size: "high",
      limits: [limits("claude", [used(60)])],
    });

    expect(decision).toEqual({ kind: "primary", size: "high", selection: claudeOpus });
  });

  it("keeps the seat when no limits are known", () => {
    expect(pickQuotaAwareSeat({ tiers, size: "high", limits: [] }).kind).toBe("primary");
  });

  it("falls back to the next higher tier on another provider when exhausted", () => {
    const decision = pickQuotaAwareSeat({
      tiers,
      size: "high",
      limits: [limits("claude", [used(100)]), limits("codex", [used(20)])],
    });

    expect(decision).toMatchObject({
      kind: "fallback",
      selection: codex,
      fallbackSize: "ultra",
      skipped: claudeOpus,
      pressure: { reason: "exhausted", resetsAt: "2026-12-07T20:00:00.000Z" },
    });
  });

  it("treats remaining quota below the threshold as low", () => {
    const decision = pickQuotaAwareSeat({
      tiers,
      size: "high",
      limits: [limits("claude", [used(92)])],
      minRemainingPercent: 10,
    });

    expect(decision).toMatchObject({ kind: "fallback", pressure: { reason: "low" } });
  });

  it("ignores a model-scoped window that does not limit the seat's model", () => {
    const decision = pickQuotaAwareSeat({
      tiers,
      size: "medium",
      limits: [limits("claude", [used(100, ["opus"])])],
    });

    expect(decision).toEqual({ kind: "primary", size: "medium", selection: claudeSonnet });
  });

  it("reports constrained when every configured seat is out of quota", () => {
    const decision = pickQuotaAwareSeat({
      tiers,
      size: "ultra",
      limits: [limits("claude", [used(100)]), limits("codex", [used(100)])],
    });

    expect(decision).toMatchObject({ kind: "constrained", selection: codex });
  });

  it("reports an unset seat", () => {
    const partial = resolveEffectiveModelTiers({
      enabled: true,
      global: { medium: claudeSonnet },
      projects: {},
      agents: {},
    });
    expect(pickQuotaAwareSeat({ tiers: partial, size: "ultra", limits: [] })).toEqual({
      kind: "unset",
      size: "ultra",
    });
  });
});

describe("fallbackSizes", () => {
  it("tries higher tiers before lower ones", () => {
    expect(fallbackSizes("medium")).toEqual(["high", "ultra"]);
    expect(fallbackSizes("high")).toEqual(["ultra", "medium"]);
    expect(fallbackSizes("ultra")).toEqual(["high", "medium"]);
  });
});
