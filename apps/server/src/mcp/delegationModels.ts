import type { Database } from "bun:sqlite";
import * as C from "@scuttle/contracts";
import * as Ids from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { type ModelTierService, readScopedModelTierConfigs } from "../services/ModelTierService.ts";
import type { UsageLimitService } from "../services/UsageLimitService.ts";
import {
  antigravityLast,
  isUsableProvider,
  makeDelegationPolicy,
} from "../services/agent/agentDelegationPolicy.ts";
import { isInboundParentThread } from "../services/environment/remote/inboundParents.ts";
import { localizeSelection } from "../services/environment/remote/localizeSelection.ts";
import { readAgentById } from "../services/agent/agentStore.ts";
import { ruleOut } from "../services/agent/modelFallbackStore.ts";
import { resolveRoleModel, tierSizeOf } from "../services/agent/roleModels.ts";
import { readAgentIdForThread } from "../services/agent/agentWorkStore.ts";
import type { DelegationWarning, ModelSource } from "./delegationMcpTypes.ts";
import type { McpSessionContext } from "./McpSessionRegistry.ts";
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
  "The model stack is off in Settings, so every single-model role runs on your own model and effort, and panel and council cannot start. Pass providerId and model to pick a different worker model.";

const describeRoleModelsContext = (tiers: C.ResolvedModelTiers, agent: C.Agent | null) => {
  if (!tiers.enabled) return { configured: {}, note: STACK_OFF_NOTE };
  const single = ([...C.MODEL_TIER_SIZES, "agent"] as const).flatMap((role) => {
    const found = resolveRoleModel(tiers, agent, role);
    return found ? [[role, { ...found.model, source: found.source }] as const] : [];
  });
  const multiSeat = C.MultiSeatRole.literals.flatMap((role) => {
    const slot = tiers[role];
    return slot.kind === "set" && slot.value.length > 0
      ? [[role, { seats: slot.value, source: slot.source }] as const]
      : [];
  });
  return {
    configured: {
      ...Object.fromEntries(single),
      ...Object.fromEntries(
        tiers.customRoles.map((role) => [
          role.key,
          { ...role.selection, source: role.source, description: role.description },
        ]),
      ),
      ...Object.fromEntries(multiSeat),
    },
    note: "`configured` is what each tier runs here (`medium` for everyday workers, `high` for complex coding/design/debugging, `ultra` for max-intelligence escalation — use rarely, only when truly required). `source` is the model-tier scope (agent, project, or global) or agent-profile. `panel` and `council` start one worker per entry in `seats`. Any unset tier runs on your own model and effort.",
  };
};

interface RoleModelScope {
  readonly projectId?: string | undefined;
  readonly agentId?: string | undefined;
  readonly agent?: C.Agent | null | undefined;
}

/** Resolves roles against the scopes a caller names, without needing a thread session. */
export const describeRoleModelsFor = (
  configs: C.ScopedModelTierConfigs,
  scope: RoleModelScope = {},
) =>
  describeRoleModelsContext(
    C.resolveEffectiveModelTiers(configs, {
      ...(scope.projectId === undefined ? {} : { projectId: scope.projectId }),
      ...(scope.agentId === undefined ? {} : { agentId: scope.agentId }),
    }),
    scope.agent ?? null,
  );

export const describeRoleModels = (db: Database, session: McpSessionContext) => {
  const agentId = session.agentId ?? readAgentIdForThread(db, session.threadId) ?? undefined;
  const agent = agentId ? readAgentById(db, agentId) : null;
  return describeRoleModelsFor(readScopedModelTierConfigs(db), {
    projectId: session.projectId,
    ...(agentId === undefined ? {} : { agentId }),
    agent,
  });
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
  readonly ruledOut?: C.ModelFallback["ruledOut"];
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
  const usable = new Set(enabled.filter(isUsableProvider).map((p) => p.id));
  return (selection) => usable.has(selection.providerId) && policy.check(selection) === null;
};

const localizeSlot = (
  selection: C.ModelSelection,
  snapshots: ReadonlyArray<C.ProviderSnapshot>,
  inbound: boolean,
  global: boolean,
) => {
  if (inbound) return localizeSelection(selection, snapshots);
  if (!global || snapshots.some((provider) => provider.id === selection.providerId)) return;

  const local = localizeSelection(selection, snapshots);
  return local.kind === "localized" ? local : undefined;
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
  if (!found && input.role?.startsWith("custom:"))
    throw new Error("Unknown custom role: " + input.role);
  if (!found) return { selection: undefined, source: "agent-default" };
  const configured = input.effort ? { ...found.model, effort: input.effort } : found.model;
  if (found.source === "agent-profile") return { selection: configured, source: "agent-profile" };

  const local = localizeSlot(
    configured,
    snapshots,
    isInboundParentThread(db, session.threadId),
    found.source === "global",
  );
  if (local?.kind === "unavailable") throw new Error(local.message);

  const selection = local?.selection ?? configured;
  const warning =
    local?.kind === "localized"
      ? { warning: { code: "provider_localized" as const, message: local.warning } }
      : {};
  const size = tierSizeOf(tiers, found.model);
  if (!size) return { selection, source: "role-tier", ...warning };
  return {
    selection,
    source: "role-tier",
    ...warning,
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
    // Only a used-up window moves the worker off a configured seat, unless a preset asks for more.
    minRemainingPercent: 0,
  });
  if (decision.kind !== "fallback") return choice;
  const { size, skipped, fallbackSize, pressure, selection } = decision;
  const resets = pressure.resetsAt ? `, which resets at ${pressure.resetsAt}` : "";
  const spent =
    pressure.reason === "exhausted"
      ? `has used up its ${pressure.windowLabel} limit${resets}`
      : `has ${Math.floor(pressure.remainingPercent)}% of its ${pressure.windowLabel} limit left${resets}`;
  const message = `The ${size} seat (${skipped.model}) ${spent}, so the worker runs on the ${fallbackSize} seat (${selection.model}). Pass providerId and model to pick the worker yourself.`;
  return {
    ...choice,
    selection: effort ? { ...selection, effort } : selection,
    warning: { code: "quota_fallback" as const, message },
    ruledOut: [ruleOut(skipped, `It ${spent}.`)],
  };
});

interface SeatChoice {
  readonly warnings: ReadonlyArray<DelegationWarning>;
  readonly failures: ReadonlyArray<C.InboundDelegationFailure>;
  readonly seats: ReadonlyArray<C.ModelSelection>;
  readonly source: ModelSource;
}

export const emptySeatsMessage = (role: C.MultiSeatRole, stackEnabled: boolean): string =>
  stackEnabled
    ? `Role "${role}" has 0 seats, so no ${role} can start. Ask the user to add ${role} seats in Settings → Model stack, then try again. Pass providerId and model to run one worker instead.`
    : `Role "${role}" has 0 seats because the model stack is off, so no ${role} can start. Ask the user to turn on the model stack and add ${role} seats in Settings → Model stack, then try again. Pass providerId and model to run one worker instead.`;

export const pickSeats = (
  db: Database,
  session: McpSessionContext,
  input: Pick<DelegateSeatsMcpInput, "role" | "effort">,
  snapshots: ReadonlyArray<C.ProviderSnapshot>,
  inbound: boolean,
): SeatChoice => {
  const { tiers } = resolveContext(db, session);
  const slot = tiers[input.role];
  const configured = C.slotValue(slot) ?? [];
  if (configured.length === 0) throw new Error(emptySeatsMessage(input.role, tiers.enabled));
  const withEffort = (seat: C.ModelSelection): C.ModelSelection =>
    input.effort ? { ...seat, effort: input.effort } : seat;
  const failures: C.InboundDelegationFailure[] = [];
  const warnings: DelegationWarning[] = [];
  const seats = configured.map(withEffort).flatMap((selection, index) => {
    const local = localizeSlot(
      selection,
      snapshots,
      inbound,
      slot.kind === "set" && slot.source === "global",
    );
    if (!local) return [selection];

    if (local.kind === "unavailable") {
      const seat = `${input.role} ${index + 1}/${configured.length}: ${selection.model}`;
      failures.push({ seat, message: local.message });
      return [];
    }
    if (local.kind === "localized")
      warnings.push({ code: "provider_localized", message: local.warning });

    return [local.selection];
  });
  if (!seats.length) throw new Error(failures.map((failure) => failure.message).join(" "));

  return { seats, source: "role-tier", warnings, failures };
};

export const singleSeatWarning = (role: C.MultiSeatRole, model: string | undefined): string =>
  `Role "${role}" has only one seat configured, so one worker runs on ${model ?? "its model"} instead of an independent ${role}. Add seats in Settings → Model stack.`;

export const fallthroughWarning = (role: string | undefined, sel: C.ModelSelection): string => {
  const cause =
    role === undefined
      ? "No model or role was given"
      : `Role "${role}" has no model tier configured (it is not set at any scope)`;
  const effort = sel.effort ? ` at ${sel.effort} effort` : "";
  return `${cause}, so the worker runs on this agent's own model ${sel.model}${effort}, at its price. For a cheaper worker pass role medium (if configured), or providerId and model. To configure tiers, ask the user to open Settings → Model stack or update them with scuttle_model_stack_update.`;
};
