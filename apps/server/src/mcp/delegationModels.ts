import type { Database } from "bun:sqlite";
import * as C from "@scuttle/contracts";
import * as Ids from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { type ModelTierService, readScopedModelTierConfigs } from "../services/ModelTierService.ts";
import type { UsageLimitService } from "../services/UsageLimitService.ts";
import { antigravityLast, makeDelegationPolicy } from "../services/agent/agentDelegationPolicy.ts";
import { readAgentById } from "../services/agent/agentStore.ts";
import { resolveRoleModel } from "../services/agent/roleModels.ts";
import { readAgentIdForThread } from "../services/agent/agentWorkStore.ts";
import type { DelegationWarning, ModelSource } from "./delegationMcpTypes.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
import type { Seat } from "../services/agent/agentSeatOps.ts";
import type { DelegateSeatsMcpInput, DelegateTaskMcpInput } from "./delegateTaskArgs.ts";

const resolveContext = (db: Database, session: McpSessionContext) => {
  const agentId = session.agentId ?? readAgentIdForThread(db, session.threadId) ?? undefined;
  return {
    agent: agentId ? readAgentById(db, agentId) : null,
    tiers: C.resolveEffectiveModelTiers(readScopedModelTierConfigs(db), {
      projectId: session.projectId,
      ...(agentId ? { agentId } : {}),
    }),
  };
};

const STACK_OFF_NOTE =
  "The model stack is off in Settings, so every role, panel, and council runs one worker on your own model and effort. Pass providerId and model to pick a different worker model.";

export const describeRoleModels = (db: Database, session: McpSessionContext) => {
  const { agent, tiers } = resolveContext(db, session);
  if (!tiers.enabled) return { configured: {}, note: STACK_OFF_NOTE };
  const single = C.AgentModelRole.literals.flatMap((role) => {
    const found = resolveRoleModel(tiers, agent, role);
    return found ? [[role, { ...found.model, source: found.source }] as const] : [];
  });
  const multiSeat = C.MultiSeatRole.literals.flatMap((role) => {
    const { value: seats = [], source } = tiers[role];
    return seats.length > 0 ? [[role, { seats, source }] as const] : [];
  });
  return {
    configured: { ...Object.fromEntries(single), ...Object.fromEntries(multiSeat) },
    note: "`configured` is what each role runs here. `source` is the model-tier scope (agent, project, global, or astack for ~/.config/astack/models.md) or agent-profile (the agent's own model stack). `panel` and `council` start one worker per entry in `seats`. Any other role missing from it runs the worker on your own model and effort. Pass providerId and model to pick a cheaper worker.",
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

const UNUSABLE_STATUSES: ReadonlySet<C.ProviderStatusKind> = new Set([
  "unauthenticated",
  "unavailable",
  "disabled",
]);

/** A worker model read from a tier size, with what it takes to swap in another size's seat. */
interface TierSeat {
  readonly size: C.ModelTierSize;
  readonly target: { readonly projectId: string; readonly agentId?: string };
  readonly eligible: (selection: C.ModelSelection) => boolean;
}

interface ModelChoice {
  readonly selection: C.ModelSelection | undefined;
  readonly source: ModelSource;
  readonly tierSeat?: TierSeat;
  readonly warning?: DelegationWarning;
}

const canStartSeat = (
  db: Database,
  session: McpSessionContext,
  agent: C.Agent | null,
  enabled: ReadonlyArray<C.ProviderSnapshot>,
  callerProviderKind: C.ProviderKind | undefined,
): TierSeat["eligible"] => {
  const policy = makeDelegationPolicy(db, {
    parentThreadId: Ids.ThreadId.make(session.threadId),
    agent,
    callerProviderKind: callerProviderKind ?? null,
  });
  const usable = new Set(enabled.filter((p) => !UNUSABLE_STATUSES.has(p.status)).map((p) => p.id));
  return (selection) => usable.has(selection.providerId) && policy.check(selection) === null;
};

export const pickModel = (
  db: Database,
  session: McpSessionContext,
  input: DelegateTaskMcpInput,
  snapshots: ReadonlyArray<C.ProviderSnapshot>,
  callerProviderKind: C.ProviderKind | undefined,
): ModelChoice => {
  const enabled = antigravityLast(
    snapshots.filter((provider) => provider.enabled),
    callerProviderKind,
  );
  if (input.providerId || input.model) {
    const provider = input.providerId
      ? enabled.find((candidate) => candidate.id === input.providerId)
      : (enabled.find((candidate) => candidate.models.some((m) => m.slug === input.model)) ??
        enabled.find((candidate) => candidate.id === session.providerId) ??
        enabled[0]);
    if (!provider)
      throw new Error(
        input.providerId ? `Provider "${input.providerId}" unavailable.` : "No enabled provider.",
      );
    return { selection: snapSel(provider, input.model, input.effort), source: "arguments" };
  }
  const { agent, tiers } = resolveContext(db, session);
  if (!tiers.enabled) return { selection: undefined, source: "model-stack-off" };
  // A delegation with no role runs as "medium", so that role's model is what gets used.
  const found = resolveRoleModel(tiers, agent, input.role ?? "medium");
  if (!found) return { selection: undefined, source: "agent-default" };
  const selection = input.effort ? { ...found.model, effort: input.effort } : found.model;
  if (found.source === "agent-profile") return { selection, source: "agent-profile" };
  const size = C.MODEL_TIER_SIZES.find((candidate) => tiers.sizes[candidate].value === found.model);
  if (!size) return { selection, source: "role-tier" };
  return {
    selection,
    source: "role-tier",
    tierSeat: {
      size,
      target: { projectId: session.projectId, ...(agent ? { agentId: agent.id } : {}) },
      eligible: canStartSeat(db, session, agent, enabled, callerProviderKind),
    },
  };
};

/** Swaps a tier seat whose plan quota is used up for the nearest size that can still run. */
export const fallBackOnQuota = Effect.fn("delegationModels.fallBackOnQuota")(function* (
  deps: {
    readonly modelTiers: ModelTierService["Service"];
    readonly usageLimits: UsageLimitService["Service"];
  },
  choice: ModelChoice,
  effort: C.ModelSelection["effort"],
) {
  if (!choice.tierSeat) return choice;
  const decision = yield* deps.modelTiers.resolveQuotaAwareSeat({
    ...choice.tierSeat,
    limits: yield* deps.usageLimits.cached(),
    // Only a used-up window moves the worker off the seat the user configured, not a low one.
    minRemainingPercent: 0,
  });
  if (decision.kind !== "fallback") return choice;
  const { size, skipped, fallbackSize, pressure, selection } = decision;
  const resets = pressure.resetsAt ? `, which resets at ${pressure.resetsAt}` : "";
  const message = `The ${size} seat (${skipped.model}) has used up its ${pressure.windowLabel} limit${resets}, so the worker runs on the ${fallbackSize} seat (${selection.model}). Pass providerId and model to pick the worker yourself.`;
  return {
    ...choice,
    selection: effort ? { ...selection, effort } : selection,
    warning: { code: "quota_fallback" as const, message },
  };
});

interface SeatChoice {
  readonly seats: ReadonlyArray<Seat>;
  readonly source: ModelSource;
  readonly configured: number;
}

export const pickSeats = (
  db: Database,
  session: McpSessionContext,
  input: Pick<DelegateSeatsMcpInput, "role" | "effort">,
): SeatChoice => {
  const { agent, tiers } = resolveContext(db, session);
  if (!tiers.enabled) return { seats: [undefined], source: "model-stack-off", configured: 0 };
  const withEffort = (seat: Seat): Seat =>
    seat && input.effort ? { ...seat, effort: input.effort } : seat;
  const configured = tiers[input.role].value ?? [];
  if (configured.length > 0)
    return {
      seats: configured.map(withEffort),
      source: "role-tier",
      configured: configured.length,
    };
  const reviewer = resolveRoleModel(tiers, agent, "review");
  return {
    seats: [withEffort(reviewer?.model)],
    source: !reviewer
      ? "agent-default"
      : reviewer.source === "agent-profile"
        ? "agent-profile"
        : "role-tier",
    configured: 0,
  };
};

export const singleSeatWarning = (
  role: C.MultiSeatRole,
  choice: Pick<SeatChoice, "source" | "configured">,
  model: string | undefined,
): string => {
  const runs = `one worker runs on ${model ?? "its model"} instead of an independent ${role}`;
  if (choice.source === "model-stack-off")
    return `The model stack is off, so ${runs}. To give ${role} its own seats, ask the user to turn on the model stack in Settings → Model stack.`;
  const { configured } = choice;
  const cause =
    configured === 0
      ? `Role "${role}" has no seats configured`
      : `Role "${role}" has only one seat configured`;
  return `${cause}, so ${runs}. Add seats in Settings → Model stack, or a "${role}:" line in ~/.config/astack/models.md.`;
};

export const fallthroughWarning = (role: string | undefined, sel: C.ModelSelection): string => {
  const cause =
    role === undefined
      ? "No model or role was given"
      : `Role "${role}" has no model tier configured (it inherits at every scope)`;
  const effort = sel.effort ? ` at ${sel.effort} effort` : "";
  return `${cause}, so the worker runs on this agent's own model ${sel.model}${effort}, at its price. For a cheaper worker pass a role with a configured tier (such as nano or small), or model and effort. To configure tiers, ask the user to open Settings → Model stack.`;
};
