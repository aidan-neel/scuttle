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
  global: { medium: claudeSonnet, large: claudeOpus, xlarge: codex },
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
      size: "large",
      limits: [limits("claude", [used(60)])],
    });

    expect(decision).toEqual({ kind: "primary", size: "large", selection: claudeOpus });
  });

  it("keeps the seat when no limits are known", () => {
    expect(pickQuotaAwareSeat({ tiers, size: "large", limits: [] }).kind).toBe("primary");
  });

  it("falls back to the next larger seat on another provider when exhausted", () => {
    const decision = pickQuotaAwareSeat({
      tiers,
      size: "large",
      limits: [limits("claude", [used(100)]), limits("codex", [used(20)])],
    });

    expect(decision).toMatchObject({
      kind: "fallback",
      selection: codex,
      fallbackSize: "xlarge",
      skipped: claudeOpus,
      pressure: { reason: "exhausted", resetsAt: "2026-12-07T20:00:00.000Z" },
    });
  });

  it("treats remaining quota below the threshold as low", () => {
    const decision = pickQuotaAwareSeat({
      tiers,
      size: "large",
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
      size: "xlarge",
      limits: [limits("claude", [used(100)]), limits("codex", [used(100)])],
    });

    expect(decision).toMatchObject({ kind: "constrained", selection: codex });
  });

  it("reports an unset seat", () => {
    expect(pickQuotaAwareSeat({ tiers, size: "nano", limits: [] })).toEqual({
      kind: "unset",
      size: "nano",
    });
  });
});

describe("fallbackSizes", () => {
  it("tries larger seats before smaller ones", () => {
    expect(fallbackSizes("medium")).toEqual(["large", "xlarge", "max", "small", "nano"]);
    expect(fallbackSizes("design")).toEqual(["max", "xlarge", "large", "medium", "small", "nano"]);
  });
});
