import {
  type AgentDelegation,
  type AgentDelegationStatus,
  type DelegationLink,
  isActiveDelegationStatus,
  type ProviderKind,
  type Thread,
} from "@scuttle/contracts";
import {
  crewKeyLabel,
  findDelegationForThread,
  findParentAgent,
} from "@/components/agents/crewModel.ts";
import { type WorkerStatus, workerMood, workerStatus } from "@/components/agents/crewStatus.ts";
import { type WorkerLook, workerLook } from "@/components/agents/workerLook.ts";
import type { BotMood } from "@/lib/botMood.ts";
import { modelLabel } from "@/lib/modelName.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";

const NO_DELEGATIONS: ReadonlyArray<AgentDelegation> = [];

export interface WorkerSource {
  readonly delegation: AgentDelegation | undefined;
  readonly link: DelegationLink | undefined;
  readonly thread: Thread | undefined;
}

export const workerSourceName = ({ delegation, link, thread }: WorkerSource): string => {
  const work = delegation ?? link;
  return work === undefined ? (thread?.title ?? "Thread") : crewKeyLabel(work);
};

/** Each selector returns a stored object, so an event about another thread leaves this one alone. */
export function useWorkerSource(threadId: string): WorkerSource {
  const thread = useWorkspaceSelector((s) => s.threads.find((t) => t.id === threadId));
  const delegation = useWorkspaceSelector((s) =>
    findDelegationForThread(threadId, s.threadDelegations, s.agentWork),
  );
  const link = useWorkspaceSelector((s) =>
    s.delegationLinks.find((candidate) => candidate.childThreadId === threadId),
  );

  return { delegation, link, thread };
}

export interface WorkerDetails {
  readonly name: string;
  readonly title: string;
  readonly look: WorkerLook;
  readonly mood: BotMood;
  readonly status: WorkerStatus;
  readonly model: { readonly name: string; readonly provider: ProviderKind | undefined } | null;
  readonly clock: { readonly since: string; readonly until: string | undefined } | null;
  readonly helpers: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly model: string;
  }>;
}

export type WorkerSummary =
  | { readonly kind: "loading" }
  | { readonly kind: "missing" }
  | { readonly kind: "found"; readonly details: WorkerDetails };

/** A plain thread has no delegation, so its own run state stands in for one. */
const threadStatus = (thread: Thread | undefined): AgentDelegationStatus | "idle" => {
  if (thread?.status.kind === "running") return "running";
  return thread?.status.kind === "error" ? "failed" : "idle";
};

const clockOf = (delegation: AgentDelegation | undefined): WorkerDetails["clock"] => {
  if (delegation === undefined) return null;
  if (isActiveDelegationStatus(delegation.status)) {
    return { since: delegation.createdAt, until: undefined };
  }

  return delegation.completedAt === undefined
    ? null
    : { since: delegation.createdAt, until: delegation.completedAt };
};

export function useWorkerSummary(threadId: string): WorkerSummary {
  const source = useWorkerSource(threadId);
  const links = useWorkspaceSelector((s) => s.delegationLinks);
  const started = useWorkspaceSelector((s) => s.threadDelegations[threadId] ?? NO_DELEGATIONS);
  const loading = useWorkspaceSelector((s) => s.loading || s.delegationLinksEpoch === null);
  const agents = useWorkspaceSelector((s) => s.agents);
  const providers = useWorkspaceSelector((s) => s.providers);

  const { delegation, link, thread } = source;
  const work = delegation ?? link;
  if (work === undefined && thread === undefined) return { kind: loading ? "loading" : "missing" };

  const bot = agents.find((agent) => agent.primaryThreadId === threadId);
  const lead = findParentAgent(agents, {
    agentId: delegation?.agentId,
    parentThreadId: work?.parentThreadId,
  });
  const status = work?.status ?? threadStatus(thread);
  const model = delegation?.modelSelection.model ?? link?.model ?? thread?.modelSelection.model;
  const provider = delegation?.modelSelection.providerKind ?? thread?.modelSelection.providerKind;
  const ownDelegations = started.filter((d) => d.parentThreadId === threadId);
  const helpers =
    ownDelegations.length > 0
      ? ownDelegations.map((d) => ({ id: d.id, title: d.title, model: d.modelSelection.model }))
      : links
          .filter((l) => l.parentThreadId === threadId)
          .map((l) => ({ id: l.delegationId, title: l.title, model: l.model }));

  return {
    kind: "found",
    details: {
      name: workerSourceName(source),
      title: work?.title ?? thread?.title ?? "Thread",
      look: workerLook({ key: work?.key, childThreadId: threadId }, bot, lead),
      mood: status === "idle" ? "idle" : workerMood({ status }, false),
      status:
        status === "idle" ? { text: "Idle", tone: "quiet" } : workerStatus({ status }, undefined),
      model: model === undefined ? null : { name: modelLabel(providers, model), provider },
      clock: clockOf(delegation),
      helpers: helpers.map((helper) => ({ ...helper, model: modelLabel(providers, helper.model) })),
    },
  };
}
