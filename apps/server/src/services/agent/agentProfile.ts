import type { Database } from "bun:sqlite";
import {
  type Agent,
  type AgentMemory,
  type ResolvedModelTiers,
  formatResolvedModelTiers,
  resolveEffectiveModelTiers,
} from "@scuttle/contracts";
import { readScopedModelTierConfigs } from "../ModelTierService.ts";
import { policyLines } from "../modelStack/policyText.ts";
import { readSkillSettings } from "../skillSettings.ts";
import { workKeyPrefix } from "./agentIssueStore.ts";
import { formatRoleOverrides } from "./agentModelStackText.ts";
import { AGENT_ORCHESTRATION_GUIDELINES, MAX_INSTRUCTIONS_CHARS } from "./agentOrchestration.ts";
import { AGENT_AUTONOMY_GUIDELINES } from "./agentAutonomy.ts";
import { AGENT_VOICE_GUIDELINES, SPEAK_THROUGH_TOOLS } from "./agentVoice.ts";
import { listMemories } from "./agentStore.ts";
import { truncate } from "./agentText.ts";
import { formatMemoryLine } from "./memoryMatching.ts";

export const agentInstructions = (agent: Agent): string =>
  truncate(agent.instructionsMd, MAX_INSTRUCTIONS_CHARS);

export const selectPinnedMemories = (db: Database, agentId: string): ReadonlyArray<AgentMemory> =>
  listMemories(db, agentId, 50)
    .filter((m) => m.pinned)
    .slice(0, 6);

export const LEAD_BEHAVIOR = [
  "<scuttle_agent_context>",
  "Messaging & Link Rules (always apply unless explicitly changed by the user; they replace older rules about announcing work or message length):",
  AGENT_VOICE_GUIDELINES,
  "Model Stack Orchestration:",
  AGENT_ORCHESTRATION_GUIDELINES,
  AGENT_AUTONOMY_GUIDELINES,
  "</scuttle_agent_context>",
].join("\n\n");

function restBridge(db: Database, agent: Agent, apiBaseUrl: string) {
  const skillsEnabled = readSkillSettings(db).enabled;
  const agentBase = `${apiBaseUrl}/api/agents/${agent.id}`;
  const keyPrefix = workKeyPrefix(db, agent.projectId, agent.projectName);
  return [
    `Scuttle Agent REST Bridge (env: SCUTTLE_API_URL, SCUTTLE_AGENT_ID${skillsEnabled ? ", SCUTTLE_SKILLS_DIR" : ""}). Send -H "$SCUTTLE_API_AUTH":`,
    "- Prefer the Scuttle MCP tools for issues and memories: scuttle_issue_list, scuttle_issue_create, scuttle_issue_update (also comments and escalation: state needs_you, assignee user), scuttle_memory_list (with query to search), scuttle_memory_save, scuttle_memory_delete, and for your scratchpad: scuttle_scratchpad_read, scuttle_scratchpad_write. Tools not loaded up front run through scuttle_tool_call; get their input schemas from scuttle_tool_search. Use REST only without MCP.",
    `- Update agent profile (name, purpose, instructionsMd, modelStack): curl -sS -X PATCH "${agentBase}" -H "Content-Type: application/json" -d '{"purpose":"...","instructionsMd":"..."}'`,
    `- List providers and models: curl -sS "${apiBaseUrl}/api/providers"`,
    ...(skillsEnabled
      ? [`- List vendored /scuttle:* skills: curl -sS "${apiBaseUrl}/api/skills"`]
      : []),
    `- Scoped model tiers (prefer scuttle_model_stack_get / scuttle_model_stack_update; change only when the user asks): GET/PUT "${apiBaseUrl}/api/model-tiers"`,
    `- Delegate worker (role: coding|worker|exploration|verification|debugging|design|kernel|ml|hard|escalation|review or a configured custom key; panel and council need the scuttle_delegate_task MCP tool): curl -sS -X POST "${agentBase}/delegations" -H "Content-Type: application/json" -d '{"role":"medium","kind":"pr","title":"...","brief":"...","runtime":"worktree"}' (optional "providerId" and "model" pin the worker model; returns a "key" like ${keyPrefix}-42, shared with issues, and a "link" to put in your reply verbatim)`,
    `- Delegation status or follow-up (prefer the scuttle_task_status / scuttle_task_answer / scuttle_task_message MCP tools): GET "${apiBaseUrl}/api/delegations/<delegationId>" returns its status and resultSummary; POST "${apiBaseUrl}/api/delegations/<delegationId>/messages" with '{"message":"..."}' queues the message as a running worker's next turn, or reopens a settled or canceled worker (only when it holds uncommitted state or a live process). Don't poll: Scuttle starts a turn here as workers settle`,
    `- REST fallback for issues and memories (always send "actor":"agent" / "source":"agent"): GET/POST ${agentBase}/issues, PATCH/DELETE ${agentBase}/issues/<issueId>, POST ${agentBase}/issues/<issueId>/comments, GET ${agentBase}/issues/<issueId>/activities (comments and state history; <issueId> is the id, not the key), GET ${agentBase}/memories?q=<query>, scratchpad GET/PUT ${agentBase}/scratchpad with '{"content":"...","mode":"replace"}'`,
    `- Trigger check-in: POST "${agentBase}/checkins"`,
  ].join("\n");
}

export function stackPolicySections(db: Database, tiers: ResolvedModelTiers) {
  return {
    "model tiers":
      "Model Stack (Head -> Project -> Global; nothing is set by default):\n" +
      formatResolvedModelTiers(tiers),
    policy: policyLines(db).join("\n"),
  };
}

export function profileSections(
  db: Database,
  agent: Agent,
  apiBaseUrl: string,
  tiers: ResolvedModelTiers,
  pinned: ReadonlyArray<AgentMemory>,
  systemAppend: boolean,
  speaksThroughTools: boolean,
) {
  return {
    behavior: systemAppend ? "" : LEAD_BEHAVIOR,
    "messaging rules": speaksThroughTools ? SPEAK_THROUGH_TOOLS : "",
    "agent profile": [
      `Agent: ${agent.name} (${agent.id})`,
      agent.kind === "orchestrator"
        ? "Scope: Orchestrator (all projects, agents, and linked machines)"
        : `Project: ${agent.projectName} (${agent.projectPath})`,
      ...(agent.purpose.trim().length > 0 ? [`Purpose: ${truncate(agent.purpose, 400)}`] : []),
    ].join("\n"),
    "custom instructions": agentInstructions(agent)
      ? "Instructions (instructionsMd):\n" + agentInstructions(agent)
      : "",
    ...stackPolicySections(db, tiers),
    "role overrides": tiers.enabled ? formatRoleOverrides(agent) : "",
    "pinned memories": pinned.length
      ? [
          "<scuttle_pinned_invariants>",
          pinned.map(formatMemoryLine).join("\n"),
          "</scuttle_pinned_invariants>",
        ].join("\n")
      : "",
    "REST bridge": systemAppend ? "" : restBridge(db, agent, apiBaseUrl),
  };
}

export const buildAgentStableContext = ({
  db,
  agent,
  apiBaseUrl,
}: {
  readonly db: Database;
  readonly agent: Agent;
  readonly apiBaseUrl: string;
}) => {
  const tiers = resolveEffectiveModelTiers(readScopedModelTierConfigs(db), {
    projectId: agent.projectId,
    agentId: agent.id,
  });
  return Object.values(
    profileSections(db, agent, apiBaseUrl, tiers, selectPinnedMemories(db, agent.id), false, true),
  )
    .filter(Boolean)
    .join("\n\n");
};
