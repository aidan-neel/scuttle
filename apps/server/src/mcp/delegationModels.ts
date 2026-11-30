import type { Database } from "bun:sqlite";
import * as C from "@scuttle/contracts";
import { readScopedModelTierConfigs } from "../services/ModelTierService.ts";
import { antigravityLast } from "../services/agent/agentDelegationPolicy.ts";
import { readAgentById } from "../services/agent/agentStore.ts";
import { resolveRoleModel } from "../services/agent/roleModels.ts";
import { readAgentIdForThread } from "../services/agent/agentWorkStore.ts";
import type { ModelSource } from "./delegationMcpTypes.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import type { DelegateTaskMcpInput } from "./ScuttleMcpServer.ts";

const resolveContext = (db: Database, ctx: McpSessionContext) => {
  const agentId = ctx.agentId ?? readAgentIdForThread(db, ctx.threadId) ?? undefined;
  return {
    agent: agentId ? readAgentById(db, agentId) : null,
    tiers: C.resolveEffectiveModelTiers(readScopedModelTierConfigs(db), {
      projectId: ctx.projectId,
      ...(agentId ? { agentId } : {}),
    }),
  };
};

export const describeRoleModels = (db: Database, ctx: McpSessionContext) => {
  const { agent, tiers } = resolveContext(db, ctx);
  return {
    configured: Object.fromEntries(
      C.AgentModelRole.literals.flatMap((role) => {
        const found = resolveRoleModel(tiers, agent, role);
        return found ? [[role, { ...found.model, source: found.source }]] : [];
      }),
    ),
    note: "`configured` is what each role runs here. `source` is the model-tier scope (agent, project, or global) or agent-profile (the agent's own model stack). A role missing from it runs the worker on your own model and effort. Pass providerId and model to pick a cheaper worker.",
  };
};

const snapSel = (
  s: C.ProviderSnapshot,
  m?: string,
  eff?: C.ModelSelection["effort"],
): C.ModelSelection => ({
  providerId: s.id,
  providerKind: s.kind,
  model: m ?? s.defaultModel ?? s.models[0]?.slug ?? "default",
  ...((eff ?? s.defaultEffort) ? { effort: eff ?? s.defaultEffort } : {}),
});

export const pickModel = (
  db: Database,
  ctx: McpSessionContext,
  input: DelegateTaskMcpInput,
  snaps: ReadonlyArray<C.ProviderSnapshot>,
  callerProviderKind: C.ProviderKind | undefined,
): { readonly selection: C.ModelSelection | undefined; readonly source: ModelSource } => {
  const on = antigravityLast(
    snaps.filter((p) => p.enabled),
    callerProviderKind,
  );
  if (input.providerId || input.model) {
    const s = input.providerId
      ? on.find((p) => p.id === input.providerId)
      : (on.find((p) => p.models.some((m) => m.slug === input.model)) ??
        on.find((p) => p.id === ctx.providerId) ??
        on[0]);
    if (!s)
      throw new Error(
        input.providerId ? `Provider "${input.providerId}" unavailable.` : "No enabled provider.",
      );
    return { selection: snapSel(s, input.model, input.effort), source: "arguments" };
  }
  const { agent, tiers } = resolveContext(db, ctx);
  // A delegation with no role runs as "medium", so that role's model is what gets used.
  const found = resolveRoleModel(tiers, agent, input.role ?? "medium");
  if (!found) return { selection: undefined, source: "agent-default" };
  return {
    selection: input.effort ? { ...found.model, effort: input.effort } : found.model,
    source: found.source === "agent-profile" ? "agent-profile" : "role-tier",
  };
};

export const fallthroughWarning = (role: string | undefined, sel: C.ModelSelection): string => {
  const cause =
    role === undefined
      ? "No model or role was given"
      : `Role "${role}" has no model tier configured (it inherits at every scope)`;
  const effort = sel.effort ? ` at ${sel.effort} effort` : "";
  return `${cause}, so the worker runs on this agent's own model ${sel.model}${effort}, at its price. For a cheaper worker pass a role with a configured tier (such as nano or small), or model and effort. To configure tiers, ask the user to open Settings → Model stack.`;
};
