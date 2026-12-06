import type {
  Agent,
  AgentDelegation,
  CrewApproval,
  RespondApprovalInput,
  Thread,
} from "@scuttle/contracts";
import { type BotAvatar, botAvatarFor, deriveBotAvatar } from "@scuttle/shared/botAvatar";
import { useEffect } from "react";
import { crewKeyLabel } from "@/components/agents/crewModel.ts";
import { type CrewMemberStatus, isMemberActive } from "@/lib/livePresence.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { useCrewApprovals } from "../useCrewApprovals.ts";

const EMPTY: ReadonlyArray<AgentDelegation> = [];

export interface CrewMember extends CrewMemberStatus {
  readonly delegationId: string;
  readonly childThreadId: string;
  readonly avatar: BotAvatar;
  readonly avatarSeed: string;
  readonly isBot: boolean;
  readonly branch?: string | undefined;
  readonly runtime?: Thread["runtime"] | undefined;
  readonly brief: string;
  readonly approval?: CrewApproval | undefined;
}

export const workerName = (delegation: AgentDelegation, bot: Agent | undefined): string =>
  bot?.name ?? crewKeyLabel(delegation);

type RoundDelegation = Pick<AgentDelegation, "status" | "createdAt" | "completedAt">;

/** Active workers plus the ones that finished since the oldest active one started. */
export const visibleDelegations = <Delegation extends RoundDelegation>(
  delegations: ReadonlyArray<Delegation>,
  roundStartedAt: string | undefined,
): ReadonlyArray<Delegation> => {
  const active = delegations.filter(isMemberActive);
  const oldestActive = active.map((delegation) => delegation.createdAt).toSorted()[0];
  const since = oldestActive ?? roundStartedAt;
  if (since === undefined) return active;
  return delegations
    .filter(
      (delegation) =>
        isMemberActive(delegation) || (delegation.completedAt ?? delegation.createdAt) >= since,
    )
    .toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
};

const crewRank = (member: CrewMemberStatus) => {
  if (member.ask !== undefined) return 0;
  return isMemberActive(member) ? 1 : 2;
};

export const sortCrew = <Member extends CrewMemberStatus>(
  members: ReadonlyArray<Member>,
): ReadonlyArray<Member> => members.toSorted((a, b) => crewRank(a) - crewRank(b));

export const delegationFace = (
  delegation: { readonly key?: string | undefined; readonly childThreadId: string },
  bot: Agent | undefined,
): { readonly avatar: BotAvatar; readonly avatarSeed: string } => {
  const avatarSeed = bot?.id ?? delegation.key ?? delegation.childThreadId;
  return {
    avatar: bot === undefined ? deriveBotAvatar(avatarSeed) : botAvatarFor(bot),
    avatarSeed,
  };
};

export const toCrewMember = (
  delegation: AgentDelegation,
  bot: Agent | undefined,
  child: Thread | undefined,
  approval: CrewApproval | undefined,
): CrewMember => {
  const { avatar, avatarSeed } = delegationFace(delegation, bot);
  return {
    delegationId: delegation.id,
    childThreadId: delegation.childThreadId,
    name: workerName(delegation, bot),
    status: delegation.status,
    createdAt: delegation.createdAt,
    completedAt: delegation.completedAt,
    resultSummary: delegation.resultSummary,
    avatar,
    avatarSeed,
    isBot: bot !== undefined,
    branch: child?.branch,
    runtime: child?.runtime,
    brief: delegation.title,
    approval,
    ask:
      approval === undefined
        ? undefined
        : { title: approval.approval.title, createdAt: approval.approval.createdAt },
  };
};

export interface Crew {
  readonly members: ReadonlyArray<CrewMember>;
  /** Asks from workers this thread did not start directly, such as a worker's own worker. */
  readonly otherAsks: ReadonlyArray<CrewApproval>;
  readonly respondOther: (
    childThreadId: string,
    approvalId: string,
    input: RespondApprovalInput,
  ) => Promise<void>;
  readonly respond: (
    member: CrewMember,
    approvalId: string,
    input: RespondApprovalInput,
  ) => Promise<void>;
}

export function useCrew(threadId: string, roundStartedAt: string | undefined): Crew {
  const delegations = useWorkspaceSelector((s) => s.threadDelegations[threadId] ?? EMPTY);
  const agents = useWorkspaceSelector((s) => s.agents);
  const threads = useWorkspaceSelector((s) => s.threads);
  const syncEpoch = useWorkspaceSelector((s) => s.syncEpoch);
  const { loadThreadDelegations, respondApproval } = useWorkspaceActions();
  const { approvals, resolve } = useCrewApprovals(threadId);

  useEffect(() => {
    void loadThreadDelegations(threadId).catch(() => undefined);
  }, [threadId, syncEpoch, loadThreadDelegations]);

  const botsByThread = new Map(agents.map((agent) => [agent.primaryThreadId, agent]));
  const threadsById = new Map(threads.map((thread) => [thread.id, thread]));
  const members = sortCrew(
    visibleDelegations(delegations, roundStartedAt).map((delegation) =>
      toCrewMember(
        delegation,
        botsByThread.get(delegation.childThreadId),
        threadsById.get(delegation.childThreadId),
        approvals.find((item) => item.delegationId === delegation.id),
      ),
    ),
  );

  const shown = new Set(members.map((member) => member.delegationId));

  return {
    members,
    otherAsks: approvals.filter((item) => !shown.has(item.delegationId)),
    respondOther: (childThreadId, approvalId, input) =>
      respondApproval(childThreadId, approvalId, input).then(() => resolve(approvalId)),
    respond: (member, approvalId, input) =>
      respondApproval(member.childThreadId, approvalId, input).then(() => resolve(approvalId)),
  };
}
