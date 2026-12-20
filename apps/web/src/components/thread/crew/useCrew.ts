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
  readonly remote?: AgentDelegation["remote"];
  readonly childThreadId: string;
  readonly avatar: BotAvatar;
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

/** The newest worker and every worker whose run overlapped the round it grew into. */
const lastRound = <Delegation extends RoundDelegation>(
  delegations: ReadonlyArray<Delegation>,
): ReadonlyArray<Delegation> => {
  const newestFirst = delegations.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
  let startedAt = newestFirst[0]?.createdAt ?? "";
  const round = newestFirst.filter((delegation) => {
    if ((delegation.completedAt ?? delegation.createdAt) < startedAt) return false;
    if (delegation.createdAt < startedAt) startedAt = delegation.createdAt;
    return true;
  });

  return round.toReversed();
};

/** Whether the crew shown is the live round's, or the last round's once a later turn ran none. */
export type CrewScope = "live" | "last-round";

/**
 * The live round's workers, or with nobody to show there, the last round's, so a surface that
 * keeps a crew's history beside it never reads as if this bot never ran any.
 */
export const railDelegations = <Delegation extends RoundDelegation>(
  delegations: ReadonlyArray<Delegation>,
  roundStartedAt: string | undefined,
): { readonly scope: CrewScope; readonly delegations: ReadonlyArray<Delegation> } => {
  const live = visibleDelegations(delegations, roundStartedAt);
  if (live.length > 0 || delegations.length === 0) return { scope: "live", delegations: live };

  return { scope: "last-round", delegations: lastRound(delegations) };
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
): { readonly avatar: BotAvatar } => ({
  avatar:
    bot === undefined
      ? deriveBotAvatar(delegation.key ?? delegation.childThreadId)
      : botAvatarFor(bot),
});

export const toCrewMember = (
  delegation: AgentDelegation,
  bot: Agent | undefined,
  child: Thread | undefined,
  approval: CrewApproval | undefined,
): CrewMember => {
  const { avatar } = delegationFace(delegation, bot);
  return {
    delegationId: delegation.id,
    remote: delegation.remote,
    childThreadId: delegation.childThreadId,
    name: workerName(delegation, bot),
    status: delegation.status,
    queuePosition: delegation.queue?.position,
    starting: delegation.starting,
    childStatus: child?.status.kind,
    createdAt: delegation.createdAt,
    completedAt: delegation.completedAt,
    resultSummary: delegation.resultSummary,
    avatar,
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
  readonly scope: CrewScope;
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

export function useCrew(
  threadId: string,
  roundStartedAt: string | undefined,
  reach: "live" | "last-round" = "live",
): Crew {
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
  const shownRound =
    reach === "last-round"
      ? railDelegations(delegations, roundStartedAt)
      : { scope: "live" as const, delegations: visibleDelegations(delegations, roundStartedAt) };
  const members = sortCrew(
    shownRound.delegations.map((delegation) =>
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
    scope: shownRound.scope,
    members,
    otherAsks: approvals.filter((item) => !shown.has(item.delegationId)),
    respondOther: (childThreadId, approvalId, input) =>
      respondApproval(childThreadId, approvalId, input).then(() => resolve(approvalId)),
    respond: (member, approvalId, input) =>
      respondApproval(member.childThreadId, approvalId, input).then(() => resolve(approvalId)),
  };
}
