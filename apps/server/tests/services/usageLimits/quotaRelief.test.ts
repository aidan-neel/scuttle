import { describe, expect, it } from "bun:test";
import {
  type ModelSelection,
  type ProviderSnapshot,
  type ProviderUsageLimitSnapshot,
  resolveEffectiveModelTiers,
} from "@scuttle/contracts";
import { sharesQuotaPool } from "../../../src/services/usage/limits/quotaPools.ts";
import { pickQuotaRelief } from "../../../src/services/usage/limits/quotaRelief.ts";
import { accountLimits, accountSnapshot } from "../../support/providerSnapshots.ts";

const claude = accountSnapshot("claude", "claude");
const claudeWork = accountSnapshot("claude-work", "claude");
const codex = accountSnapshot("codex-1", "codex");
const capped = accountLimits(claude, { session: 40, weekly: 100 });

const from: ModelSelection = {
  providerId: claude.id,
  providerKind: "claude",
  model: "claude-opus-5-6",
  effort: "high",
};

const relief = (
  providers: ReadonlyArray<ProviderSnapshot>,
  limits: ReadonlyArray<ProviderUsageLimitSnapshot>,
  rest: { leftProviderIds?: string[]; ultra?: ModelSelection } = {},
) =>
  pickQuotaRelief({
    from,
    providers,
    limits,
    tiers: resolveEffectiveModelTiers({
      enabled: true,
      global: { high: from, ...(rest.ultra ? { ultra: rest.ultra } : {}) },
      projects: {},
      agents: {},
    }),
    minRemainingPercent: 12,
    leftProviderIds: rest.leftProviderIds ?? [],
  });

describe("pickQuotaRelief", () => {
  it("never offers another model on the capped account", () => {
    const sonnet: ModelSelection = { ...from, model: "claude-sonnet-5-6" };
    expect(relief([claude], [capped], { ultra: sonnet })).toBeUndefined();
  });

  it("never offers a second entry that signs in with the same login", () => {
    const alias = accountSnapshot("claude-alias", "claude", { homePath: "/accounts/claude" });
    expect(relief([claude, alias], [capped])).toBeUndefined();
  });

  it("treats separate folders with identical readings as one subscription", () => {
    const twin = accountLimits(claudeWork, { session: 40, weekly: 100 });
    expect(sharesQuotaPool(claude, claudeWork, [capped, twin])).toBe(true);
    expect(relief([claude, claudeWork], [capped, twin])).toBeUndefined();
  });

  it("keeps the same model when another account has room", () => {
    const room = accountLimits(claudeWork, { session: 10, weekly: 20 });
    expect(relief([claude, codex, claudeWork], [capped, room])).toEqual({
      kind: "account",
      selection: { ...from, providerId: claudeWork.id },
    });
  });

  it("crosses to another vendor in the same class when no account has room", () => {
    const full = accountLimits(claudeWork, { session: 95, weekly: 60 });
    expect(relief([claude, claudeWork, codex], [capped, full])).toMatchObject({
      kind: "vendor",
      selection: { providerId: "codex-1", model: "gpt-6.3-astra" },
    });
  });

  it("does not return to an account the thread just left", () => {
    expect(
      relief([claude, claudeWork, codex], [capped], { leftProviderIds: ["claude-work"] }),
    ).toMatchObject({ selection: { providerId: "codex-1" } });
    expect(relief([claude, codex], [capped], { leftProviderIds: ["codex-1"] })).toBeUndefined();
  });
});
