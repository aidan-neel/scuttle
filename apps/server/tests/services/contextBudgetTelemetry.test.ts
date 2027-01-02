import { describe, expect, it } from "bun:test";
import {
  CONTEXT_BREAKDOWN_KEYS,
  contextOccupancyTokens,
  type ContextBreakdown,
  type TurnUsage,
} from "@scuttle/contracts";
import { SCUTTLE_MCP_TOOLS } from "../../src/mcp/mcpToolDefs.ts";
import {
  EXTERNAL_MCP_SERVER_SCHEMA_TOKENS,
  measureMcpTokens,
  type PreTurnBudget,
  reconcileContextBreakdown,
  withContextBreakdown,
} from "../../src/services/contextBudgetTelemetry.ts";

const measured: PreTurnBudget = {
  system: 3_000,
  rules: 500,
  skills: 200,
  mcp: 4_000,
  environment: 300,
  priorConversationTokens: 2_000,
  priorToolTokens: 1_000,
  userMessageTokens: 100,
};

const sum = (breakdown: ContextBreakdown) =>
  CONTEXT_BREAKDOWN_KEYS.reduce((total, key) => total + breakdown[key], 0);

const reconcile = (
  usage: TurnUsage,
  turnConversationTokens = 0,
  budget = measured,
  turnToolTokens = 0,
) => reconcileContextBreakdown({ measured: budget, turnConversationTokens, turnToolTokens, usage });

describe("reconcileContextBreakdown", () => {
  it("keeps unmeasured parts of the first request separate from system", () => {
    const usage: TurnUsage = {
      inputTokens: 2,
      cacheReadTokens: 30_000,
      outputTokens: 50,
      startContextTokens: 30_000,
    };
    const breakdown = reconcile(usage);

    expect(breakdown.system).toBe(measured.system);
    expect(breakdown.unattributed).toBe(30_052 - 11_100);
    expect(breakdown.rules).toBe(500);
    expect(breakdown.mcp).toBe(4_000);
    expect(sum(breakdown)).toBe(contextOccupancyTokens(usage));
  });

  it("caps tool output at growth beyond the turn's own text", () => {
    const usage: TurnUsage = {
      inputTokens: 2,
      cacheReadTokens: 38_000,
      outputTokens: 400,
      startContextTokens: 30_000,
    };
    const breakdown = reconcile(usage, 250, measured, 50_000);

    expect(breakdown.tools).toBe(1_000 + (38_402 - 30_000 - 250));
    expect(breakdown.conversation).toBe(2_000 + 100 + 250);
    expect(sum(breakdown)).toBe(38_402);
  });

  it("keeps all growth in conversation when the turn's text explains it", () => {
    const usage: TurnUsage = {
      inputTokens: 2,
      cacheReadTokens: 30_000,
      outputTokens: 200,
      startContextTokens: 30_000,
    };
    const breakdown = reconcile(usage, 5_000);

    expect(breakdown.tools).toBe(1_000);
    expect(breakdown.conversation).toBe(2_000 + 100 + 202);
    expect(sum(breakdown)).toBe(30_202);
  });

  it("scales a measurement larger than the reported context down to whole numbers that sum to it", () => {
    const usage: TurnUsage = { inputTokens: 5_000, outputTokens: 100, startContextTokens: 5_000 };
    const breakdown = reconcile(usage);

    expect(sum(breakdown)).toBe(5_100);
    for (const key of CONTEXT_BREAKDOWN_KEYS) {
      expect(Number.isInteger(breakdown[key])).toBe(true);
      expect(breakdown[key]).toBeGreaterThanOrEqual(0);
    }
    expect(breakdown.mcp).toBeGreaterThan(breakdown.rules);
  });

  it("counts observed tools without a first-request figure and separates unknown context", () => {
    const usage: TurnUsage = { inputTokens: 20_000, outputTokens: 100 };
    const breakdown = reconcile(usage, 100, measured, 4_000);

    expect(sum(breakdown)).toBe(20_100);
    expect(breakdown.system).toBe(measured.system);
    expect(breakdown.tools).toBe(5_000);
    expect(breakdown.unattributed).toBe(20_100 - 11_100 - 100 - 4_000);
  });

  it("never lets a context that shrank mid-turn produce a negative bucket", () => {
    const usage: TurnUsage = { inputTokens: 8_000, outputTokens: 10, startContextTokens: 40_000 };
    const breakdown = reconcile(usage, 300);

    expect(sum(breakdown)).toBe(8_010);
    for (const key of CONTEXT_BREAKDOWN_KEYS) expect(breakdown[key]).toBeGreaterThanOrEqual(0);
  });

  it("returns an all-zero breakdown for a turn with no reported usage", () => {
    const breakdown = reconcile({ inputTokens: 0, outputTokens: 0 });

    expect(sum(breakdown)).toBe(0);
    expect(Object.values(breakdown).every((value) => value === 0)).toBe(true);
  });

  it("ignores non-finite measurements instead of poisoning the sum", () => {
    const usage: TurnUsage = { inputTokens: 1_000, outputTokens: 0 };
    const breakdown = reconcile(usage, Number.NaN, { ...measured, mcp: Number.NaN });

    expect(breakdown.mcp).toBe(0);
    expect(sum(breakdown)).toBe(1_000);
  });
});

describe("withContextBreakdown", () => {
  it("returns usage untouched without a measured budget or without usage", () => {
    const usage: TurnUsage = { inputTokens: 10, outputTokens: 5 };

    expect(withContextBreakdown(usage, undefined, 0)).toBe(usage);
    expect(withContextBreakdown(undefined, measured, 0)).toBeUndefined();
  });

  it("keeps the provider's figures and adds a breakdown that sums to its occupancy", () => {
    const usage: TurnUsage = {
      inputTokens: 2,
      cacheReadTokens: 12_000,
      outputTokens: 100,
      contextWindowTokens: 200_000,
      startContextTokens: 11_900,
    };
    const result = withContextBreakdown(usage, measured, 400);

    expect(result).toMatchObject(usage);
    expect(result?.contextBreakdown && sum(result.contextBreakdown)).toBe(12_102);
  });
});

describe("measureMcpTokens", () => {
  it("counts the session's listed tool schemas and a fixed estimate per external server", () => {
    const base = measureMcpTokens({
      catalog: SCUTTLE_MCP_TOOLS,
      session: { agentId: "agent-1" },
      externalServerCount: 0,
    });
    const withServers = measureMcpTokens({
      catalog: SCUTTLE_MCP_TOOLS,
      session: { agentId: "agent-1" },
      externalServerCount: 2,
    });

    expect(base).toBeGreaterThan(0);
    expect(withServers - base).toBe(2 * EXTERNAL_MCP_SERVER_SCHEMA_TOKENS);
  });

  it("counts the extra tools for a captain but not a demoted agent", () => {
    const input = { catalog: SCUTTLE_MCP_TOOLS, externalServerCount: 0 };
    const plain = measureMcpTokens({ ...input, session: {} });
    const demoted = measureMcpTokens({ ...input, session: { agentId: "agent-1" } });
    const captain = measureMcpTokens({ ...input, session: { agentKind: "lead" } });

    expect(demoted).toBe(plain);
    expect(captain).toBeGreaterThan(plain);
  });
});
