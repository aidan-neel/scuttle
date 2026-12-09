import {
  CONTEXT_BREAKDOWN_KEYS,
  type ContextBreakdown,
  charsToTokens,
  contextOccupancyTokens,
  type TurnUsage,
} from "@scuttle/contracts";
import type { McpToolDefinition } from "../mcp/mcpToolDefs.ts";
import { listSessionTools } from "../mcp/sessionTools.ts";

/** Scuttle never probes an external MCP server's tool schemas, so each enabled one counts this many tokens. */
export const EXTERNAL_MCP_SERVER_SCHEMA_TOKENS = 1_500;
export const IMAGE_ATTACHMENT_TOKENS = 1_500;

/** The prompt sections a turn assembles itself, measured before the provider reports anything. */
export interface SectionTokens {
  readonly system: number;
  readonly rules: number;
  readonly skills: number;
  readonly environment: number;
}

export interface PreTurnBudget extends SectionTokens {
  readonly mcp: number;
  readonly priorConversationTokens: number;
  readonly priorToolTokens: number;
  readonly userMessageTokens: number;
}

export interface ReconcileInput {
  readonly measured: PreTurnBudget;
  readonly turnConversationTokens: number;
  readonly usage: TurnUsage;
}

export const joinedChars = (sections: ReadonlyArray<string>): number =>
  sections.reduce((total, section) => total + section.length, 0);

export const sectionTokensFromChars = (chars: SectionTokens): SectionTokens => ({
  system: charsToTokens(Math.max(0, chars.system)),
  rules: charsToTokens(Math.max(0, chars.rules)),
  skills: charsToTokens(Math.max(0, chars.skills)),
  environment: charsToTokens(Math.max(0, chars.environment)),
});

export const measureMcpTokens = (input: {
  readonly catalog: ReadonlyArray<McpToolDefinition>;
  readonly session: {
    readonly agentId?: string | undefined;
    readonly delegationId?: string | undefined;
  };
  readonly externalServerCount: number;
}): number =>
  charsToTokens(JSON.stringify(listSessionTools(input.catalog, input.session)).length) +
  input.externalServerCount * EXTERNAL_MCP_SERVER_SCHEMA_TOKENS;

const wholeTokens = (value: number | undefined): number =>
  value !== undefined && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;

const mapBreakdown = (
  source: ContextBreakdown,
  map: (value: number, key: keyof ContextBreakdown) => number,
): ContextBreakdown => ({
  system: map(source.system, "system"),
  tools: map(source.tools, "tools"),
  rules: map(source.rules, "rules"),
  skills: map(source.skills, "skills"),
  mcp: map(source.mcp, "mcp"),
  environment: map(source.environment, "environment"),
  conversation: map(source.conversation, "conversation"),
});

const sumBreakdown = (breakdown: ContextBreakdown): number =>
  CONTEXT_BREAKDOWN_KEYS.reduce((total, key) => total + breakdown[key], 0);

// Largest-remainder scaling keeps every bucket a whole number and the sum exactly `total`.
const scaleToTotal = (raw: ContextBreakdown, total: number): ContextBreakdown => {
  const rawSum = sumBreakdown(raw);
  const exact = mapBreakdown(raw, (value) => (value * total) / rawSum);
  const floors = mapBreakdown(exact, (value) => Math.floor(value));
  const leftover = total - sumBreakdown(floors);
  const byRemainder = CONTEXT_BREAKDOWN_KEYS.toSorted(
    (a, b) => exact[b] - floors[b] - (exact[a] - floors[a]),
  );
  const bumped = new Set(byRemainder.slice(0, leftover));

  return mapBreakdown(floors, (value, key) => value + (bumped.has(key) ? 1 : 0));
};

const fitToOccupancy = (raw: ContextBreakdown, occupancy: number): ContextBreakdown => {
  if (occupancy <= 0) return mapBreakdown(raw, () => 0);
  const rawSum = sumBreakdown(raw);
  if (rawSum === occupancy) return raw;
  if (rawSum < occupancy) return { ...raw, system: raw.system + (occupancy - rawSum) };

  return scaleToTotal(raw, occupancy);
};

/**
 * Splits the context the provider reported across the seven categories. Sections Scuttle
 * assembled keep their measured size. The harness base (`system`) is whatever the first request
 * held beyond those. Growth after the first request goes to the turn's own text first, then to
 * tool results, which never appear in assistant text. A measurement larger than the reported
 * total scales down, and the buckets always sum to the reported occupancy.
 */
export const reconcileContextBreakdown = ({
  measured,
  turnConversationTokens,
  usage,
}: ReconcileInput): ContextBreakdown => {
  const occupancy = wholeTokens(contextOccupancyTokens(usage));
  const rules = wholeTokens(measured.rules);
  const skills = wholeTokens(measured.skills);
  const mcp = wholeTokens(measured.mcp);
  const environment = wholeTokens(measured.environment);
  const priorConversation = wholeTokens(measured.priorConversationTokens);
  const priorTools = wholeTokens(measured.priorToolTokens);
  const userMessage = wholeTokens(measured.userMessageTokens);
  const turnConversation = wholeTokens(turnConversationTokens);
  const start = wholeTokens(usage.startContextTokens);
  const measuredSystem = wholeTokens(measured.system);

  const known = rules + skills + mcp + environment + priorConversation + priorTools + userMessage;
  const system = start > 0 ? Math.max(measuredSystem, start - known) : measuredSystem;
  const growth = start > 0 ? Math.max(0, occupancy - start) : turnConversation;
  const conversationGrowth = Math.min(growth, turnConversation);

  return fitToOccupancy(
    {
      system,
      tools: priorTools + (growth - conversationGrowth),
      rules,
      skills,
      mcp,
      environment,
      conversation: priorConversation + userMessage + conversationGrowth,
    },
    occupancy,
  );
};

export const withContextBreakdown = (
  usage: TurnUsage | undefined,
  measured: PreTurnBudget | undefined,
  turnConversationChars: number,
): TurnUsage | undefined => {
  if (usage === undefined || measured === undefined) return usage;
  const turnConversationTokens = charsToTokens(turnConversationChars);

  return {
    ...usage,
    contextBreakdown: reconcileContextBreakdown({ measured, turnConversationTokens, usage }),
  };
};
