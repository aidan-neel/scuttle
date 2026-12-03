import type { Database } from "bun:sqlite";
import {
  type Agent,
  type AgentCheckIn,
  isActiveDelegationStatus,
  type SendTurnInput,
  type ThreadTurn,
  type TriggerCheckInInput,
  type TurnOrigin,
} from "@scuttle/contracts";
import { AgentCheckInId, type AgentId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { checkAntigravityAutomationByProviderId } from "../../providers/antigravityPolicy.ts";
import type * as EventBus from "../EventBus.ts";
import type * as GitForgeService from "../GitForgeService.ts";
import type * as GitService from "../GitService.ts";
import { buildCheckInPrompt, formatCheckInSummary } from "./agentPrompts.ts";
import { insertCheckIn, readAgentById, updateAgentCheckInMeta } from "./agentStore.ts";
import { listAgentWorkIssues, listDelegations } from "./agentWorkStore.ts";
import { AgentServiceError } from "./errors.ts";

export const makeAgentCheckInOp = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly git: GitService.GitService["Service"];
  readonly gitForge: GitForgeService.GitForgeService["Service"];
  readonly requireAgent: (agentId: AgentId) => Effect.Effect<Agent, AgentServiceError>;
  readonly sendAgentTurn: (
    agentId: AgentId,
    input: SendTurnInput,
    options?: { readonly origin?: TurnOrigin },
  ) => Effect.Effect<ThreadTurn, AgentServiceError>;
}) => {
  const { db, eventBus, git, gitForge, requireAgent, sendAgentTurn } = deps;
  const inFlightCheckIns = new Set<AgentId>();

  const countOpenPullRequests = Effect.fn("AgentService.countOpenPullRequests")(function* (
    agent: Agent,
  ) {
    const prList = yield* gitForge
      .listPullRequests({ projectId: agent.projectId, threadId: null })
      .pipe(Effect.option);
    return prList._tag === "Some" ? prList.value.items.length : 0;
  });

  const performCheckIn = Effect.fn("AgentService.performCheckIn")(function* (
    agentId: AgentId,
    input: TriggerCheckInInput | undefined,
  ) {
    const agent = yield* requireAgent(agentId);
    const promptAgent = input?.promptAgent === true;
    if (promptAgent) {
      const blocked = checkAntigravityAutomationByProviderId(
        db,
        agent.modelSelection.providerId,
        agent.modelSelection.providerKind,
        "automated agent check-ins",
      );
      if (blocked !== null) {
        return yield* new AgentServiceError({ reason: "rejected", detail: blocked });
      }
    }

    const activeDelegations = listDelegations(db, agent.id, 50).filter((d) =>
      isActiveDelegationStatus(d.status),
    ).length;
    const openIssues = listAgentWorkIssues(db, agent.id).filter(
      (i) => i.state !== "done" && i.state !== "canceled",
    ).length;
    const repoStatus = yield* git.status(agent.projectPath, { github: [], gitlab: [] });
    const openPrs = yield* countOpenPullRequests(agent);
    const counts = { activeDelegations, openPrs, openIssues };
    const latest = readAgentById(db, agent.id) ?? agent;
    const summary = formatCheckInSummary({
      agentName: latest.name,
      gitSummary:
        repoStatus.kind === "repo"
          ? `branch ${repoStatus.branch ?? "detached"}, ${repoStatus.summary.changed} dirty file(s)`
          : "not a git repo",
      ...counts,
      focus: input?.focus,
    });

    const now = new Date().toISOString();
    const checkIn: AgentCheckIn = {
      id: AgentCheckInId.make(crypto.randomUUID()),
      agentId: agent.id,
      summary,
      ...counts,
      createdAt: now,
    };
    insertCheckIn(db, checkIn);
    updateAgentCheckInMeta(db, agent.id, {
      lastCheckInAt: now,
      lastSummary: summary,
      updatedAt: now,
    });

    const refreshed = readAgentById(db, agent.id);
    eventBus.publishSync({ kind: "agent.checkin.created", checkIn });
    if (refreshed) eventBus.publishSync({ kind: "agent.upserted", agent: refreshed });
    if (promptAgent) {
      yield* sendAgentTurn(
        agent.id,
        { prompt: buildCheckInPrompt(checkIn, input?.focus) },
        { origin: "system" },
      );
    }
    return checkIn;
  });

  return Effect.fn("AgentService.runCheckIn")(function* (
    agentId: AgentId,
    input?: TriggerCheckInInput,
  ) {
    if (inFlightCheckIns.has(agentId)) {
      return yield* new AgentServiceError({
        reason: "rejected",
        detail: "A check-in is already running for this agent.",
      });
    }

    inFlightCheckIns.add(agentId);
    return yield* performCheckIn(agentId, input).pipe(
      Effect.ensuring(Effect.sync(() => inFlightCheckIns.delete(agentId))),
    );
  });
};
