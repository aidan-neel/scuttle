import type {
  Agent,
  AgentCheckIn,
  AgentDelegation,
  AgentDelegationQuestion,
  AgentDetail,
  AgentIssue,
  AgentIssueActivity,
  AgentMemory,
  DelegationLink,
  ServerPushEvent,
} from "@scuttle/contracts";
import { upsertById } from "./collections.ts";

interface AgentWork {
  readonly memories: ReadonlyArray<AgentMemory>;
  readonly issues: ReadonlyArray<AgentIssue>;
  readonly delegations: ReadonlyArray<AgentDelegation>;
  readonly questions: ReadonlyArray<AgentDelegationQuestion>;
  readonly checkIns: ReadonlyArray<AgentCheckIn>;
}

export function cacheIssueActivities(
  cache: AgentSlice["issueActivities"],
  id: string,
  activities: readonly AgentIssueActivity[],
) {
  const next = { ...cache };
  delete next[id];
  next[id] = activities.slice(-500);
  for (const key of Object.keys(next).slice(0, -64)) delete next[key];
  return next;
}

export interface AgentSlice {
  readonly agents: ReadonlyArray<Agent>;
  readonly agentWork: Readonly<Record<string, AgentWork>>;
  readonly agentWorkEpochs: Readonly<Record<string, number>>;
  readonly issues: ReadonlyArray<AgentIssue>;
  readonly needsYouIssueCount: number;
  readonly issueActivities: Readonly<Record<string, ReadonlyArray<AgentIssueActivity>>>;
  readonly delegationLinks: ReadonlyArray<DelegationLink>;
  readonly delegationLinksEpoch: number | null;
  readonly threadDelegations: Readonly<Record<string, ReadonlyArray<AgentDelegation>>>;
  readonly threadDelegationEpochs: Readonly<Record<string, number>>;
  readonly pushedDelegationIds: ReadonlySet<string>;
  readonly deletedThreadIds: ReadonlySet<string>;
}

export const countNeedsYou = (issues: ReadonlyArray<AgentIssue>): number => {
  let count = 0;
  for (const issue of issues) {
    if (issue.state === "needs_you") count += 1;
  }
  return count;
};

export const isAgentThread = (agents: ReadonlyArray<Agent>, threadId: string): boolean =>
  agents.some((agent) => agent.primaryThreadId === threadId);

export const removeKey = <T>(
  record: Readonly<Record<string, T>>,
  key: string,
): Readonly<Record<string, T>> => {
  if (!Object.hasOwn(record, key)) return record;
  const { [key]: _removed, ...rest } = record;
  return rest;
};

const withWork = (
  slice: AgentSlice,
  agentId: string,
  update: (work: AgentWork) => AgentWork,
): AgentSlice => {
  const work = slice.agentWork[agentId];
  if (work === undefined) return slice;
  return { ...slice, agentWork: { ...slice.agentWork, [agentId]: update(work) } };
};

const withoutKeys = <T>(
  record: Readonly<Record<string, T>>,
  keys: ReadonlyArray<string>,
): Readonly<Record<string, T>> =>
  Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key)));

const toDelegationLink = (delegation: AgentDelegation): DelegationLink => ({
  delegationId: delegation.id,
  parentThreadId: delegation.parentThreadId,
  childThreadId: delegation.childThreadId,
  status: delegation.status,
  ...(delegation.queue ? { queue: delegation.queue } : {}),
  starting: delegation.starting,
  ...(delegation.key !== undefined ? { key: delegation.key } : {}),
  title: delegation.title,
  role: delegation.role,
  providerId: delegation.modelSelection.providerId,
  model: delegation.modelSelection.model,
});

const isTerminalDelegationStatus = (status: AgentDelegation["status"]): boolean =>
  status === "completed" || status === "failed" || status === "canceled";

const mergeDelegation = (
  existing: AgentDelegation | undefined,
  incoming: AgentDelegation,
): AgentDelegation => {
  if (existing === undefined) return incoming;
  const existingTerminal = isTerminalDelegationStatus(existing.status);
  const incomingTerminal = isTerminalDelegationStatus(incoming.status);
  if (existingTerminal && !incomingTerminal) return existing;
  if (incomingTerminal && !existingTerminal) return incoming;
  if (existingTerminal && incomingTerminal) {
    if (existing.completedAt === undefined) return incoming;
    if (incoming.completedAt === undefined) return existing;
    return existing.completedAt > incoming.completedAt ? existing : incoming;
  }
  if (incoming.status === "queued" && existing.status !== "queued") return existing;
  if (existing.status !== "queued" && incoming.starting && !existing.starting) return existing;
  if (existing.bounceCount > incoming.bounceCount) return existing;
  if (incoming.bounceCount > existing.bounceCount) return incoming;
  if (existing.status === "running" && incoming.status === "waiting_parent") return existing;
  return incoming;
};

const mergeDelegationLink = (
  existing: DelegationLink | undefined,
  incoming: DelegationLink,
): DelegationLink => {
  if (existing === undefined) return incoming;
  const existingTerminal = isTerminalDelegationStatus(existing.status);
  const incomingTerminal = isTerminalDelegationStatus(incoming.status);
  if (!existingTerminal && incomingTerminal) return incoming;
  return existing;
};

interface ThreadPair {
  readonly parentThreadId: string;
  readonly childThreadId: string;
}

const touchesDeletedThread = (item: ThreadPair, deletedThreadIds: ReadonlySet<string>) =>
  deletedThreadIds.has(item.parentThreadId) || deletedThreadIds.has(item.childThreadId);

const mergeWithPushed = <T extends ThreadPair>(
  existing: ReadonlyArray<T>,
  incoming: ReadonlyArray<T>,
  slice: Pick<AgentSlice, "pushedDelegationIds" | "deletedThreadIds">,
  idOf: (item: T) => string,
  merge: (existing: T | undefined, incoming: T) => T,
): ReadonlyArray<T> => {
  const { pushedDelegationIds, deletedThreadIds } = slice;
  const keptIncoming =
    deletedThreadIds.size === 0
      ? incoming
      : incoming.filter((item) => !touchesDeletedThread(item, deletedThreadIds));
  if (existing.length === 0 || pushedDelegationIds.size === 0) return keptIncoming;

  const existingById = new Map(existing.map((item) => [idOf(item), item]));
  const incomingIds = new Set<string>();
  const mergedIncoming = keptIncoming.map((item) => {
    const id = idOf(item);
    incomingIds.add(id);
    return pushedDelegationIds.has(id) ? merge(existingById.get(id), item) : item;
  });
  const preservedPushed = existing.filter((item) => {
    const id = idOf(item);
    return (
      !incomingIds.has(id) &&
      pushedDelegationIds.has(id) &&
      !touchesDeletedThread(item, deletedThreadIds)
    );
  });
  return preservedPushed.length > 0 ? [...preservedPushed, ...mergedIncoming] : mergedIncoming;
};

const upsertDelegationLink = (
  links: ReadonlyArray<DelegationLink>,
  delegation: AgentDelegation,
): ReadonlyArray<DelegationLink> => {
  const nextLink = toDelegationLink(delegation);
  const index = links.findIndex((link) => link.delegationId === delegation.id);
  if (index === -1) return [nextLink, ...links];
  const copy = [...links];
  copy[index] = nextLink;
  return copy;
};

const pruneThreadDelegationsForThread = (
  record: Readonly<Record<string, ReadonlyArray<AgentDelegation>>>,
  threadId: string,
): Readonly<Record<string, ReadonlyArray<AgentDelegation>>> => {
  let changed = Object.hasOwn(record, threadId);
  const next: Record<string, ReadonlyArray<AgentDelegation>> = {};
  for (const [parentId, items] of Object.entries(record)) {
    if (parentId === threadId) continue;
    const filtered = items.filter((item) => item.childThreadId !== threadId);
    if (filtered.length !== items.length) {
      changed = true;
    }
    next[parentId] = filtered;
  }
  return changed ? next : record;
};

const removeAgents = (slice: AgentSlice, predicate: (agent: Agent) => boolean): AgentSlice => {
  const removed = slice.agents.filter(predicate).map((agent) => agent.id);
  if (removed.length === 0) return slice;
  const removedIssueIds = slice.issues
    .filter((issue) => removed.includes(issue.agentId))
    .map((issue) => issue.id);
  const issues = slice.issues.filter((issue) => !removed.includes(issue.agentId));
  return {
    ...slice,
    agents: slice.agents.filter((agent) => !removed.includes(agent.id)),
    agentWork: withoutKeys(slice.agentWork, removed),
    agentWorkEpochs: withoutKeys(slice.agentWorkEpochs, removed),
    issues,
    needsYouIssueCount:
      issues.length === slice.issues.length ? slice.needsYouIssueCount : countNeedsYou(issues),
    issueActivities:
      removedIssueIds.length > 0
        ? withoutKeys(slice.issueActivities, removedIssueIds)
        : slice.issueActivities,
  };
};

const withLinkStatuses = (
  delegations: ReadonlyArray<AgentDelegation>,
  statuses: ReadonlyMap<string, DelegationLink>,
): ReadonlyArray<AgentDelegation> => {
  let changed = false;
  const next = delegations.map((delegation) => {
    const link = statuses.get(delegation.id);
    if (
      !link ||
      (link.status === delegation.status &&
        link.starting === delegation.starting &&
        link.queue?.position === delegation.queue?.position &&
        link.queue?.reason === delegation.queue?.reason)
    )
      return delegation;
    changed = true;
    const { queue: _queue, ...rest } = delegation;
    return {
      ...rest,
      status: link.status,
      starting: link.starting,
      ...(link.queue ? { queue: link.queue } : {}),
    };
  });
  return changed ? next : delegations;
};

export const delegationLinksLoaded = (
  slice: AgentSlice,
  links: ReadonlyArray<DelegationLink>,
  syncEpoch: number,
): Pick<
  AgentSlice,
  "delegationLinks" | "delegationLinksEpoch" | "threadDelegations" | "agentWork"
> => {
  const delegationLinks = mergeWithPushed(
    slice.delegationLinks,
    links,
    slice,
    (link) => link.delegationId,
    mergeDelegationLink,
  );
  const statuses = new Map<string, DelegationLink>(
    delegationLinks.map((link) => [link.delegationId, link]),
  );
  return {
    delegationLinks,
    delegationLinksEpoch: syncEpoch,
    threadDelegations: Object.fromEntries(
      Object.entries(slice.threadDelegations).map(([threadId, delegations]) => [
        threadId,
        withLinkStatuses(delegations, statuses),
      ]),
    ),
    agentWork: Object.fromEntries(
      Object.entries(slice.agentWork).map(([agentId, work]) => {
        const delegations = withLinkStatuses(work.delegations, statuses);
        return [agentId, delegations === work.delegations ? work : { ...work, delegations }];
      }),
    ),
  };
};

export const threadDelegationsLoaded = (
  slice: AgentSlice,
  threadId: string,
  delegations: ReadonlyArray<AgentDelegation>,
  syncEpoch: number,
): Pick<AgentSlice, "threadDelegations" | "threadDelegationEpochs"> => ({
  threadDelegations: {
    ...slice.threadDelegations,
    [threadId]: mergeWithPushed(
      slice.threadDelegations[threadId] ?? [],
      delegations,
      slice,
      (delegation) => delegation.id,
      mergeDelegation,
    ),
  },
  threadDelegationEpochs: {
    ...slice.threadDelegationEpochs,
    [threadId]: syncEpoch,
  },
});

export const agentDetailLoaded = (
  slice: AgentSlice,
  detail: Omit<AgentDetail, "primaryThread">,
  syncEpoch: number,
): AgentSlice => {
  const otherIssues = slice.issues.filter((issue) => issue.agentId !== detail.agent.id);
  const issues = [...detail.issues, ...otherIssues];
  return {
    ...slice,
    agents: upsertById(slice.agents, detail.agent),
    issues,
    needsYouIssueCount: countNeedsYou(issues),
    agentWork: {
      ...slice.agentWork,
      [detail.agent.id]: {
        memories: detail.memories,
        issues: detail.issues,
        delegations: detail.delegations,
        questions: slice.agentWork[detail.agent.id]?.questions ?? [],
        checkIns: detail.checkIns,
      },
    },
    agentWorkEpochs: {
      ...slice.agentWorkEpochs,
      [detail.agent.id]: syncEpoch,
    },
  };
};

export const applyAgentEvent = (slice: AgentSlice, event: ServerPushEvent): AgentSlice => {
  switch (event.kind) {
    case "agent.upserted":
      return { ...slice, agents: upsertById(slice.agents, event.agent) };
    case "agent.deleted":
      return removeAgents(slice, (agent) => agent.id === event.agentId);
    case "agent.memory.upserted":
      return withWork(slice, event.memory.agentId, (work) => ({
        ...work,
        memories: upsertById(work.memories, event.memory),
      }));
    case "agent.memory.deleted":
      return withWork(slice, event.agentId, (work) => ({
        ...work,
        memories: work.memories.filter((memory) => memory.id !== event.memoryId),
      }));
    case "agent.issue.upserted": {
      const issues = upsertById(slice.issues, event.issue);
      const nextSlice: AgentSlice = {
        ...slice,
        issues,
        needsYouIssueCount: countNeedsYou(issues),
      };
      return withWork(nextSlice, event.issue.agentId, (work) => ({
        ...work,
        issues: upsertById(work.issues, event.issue),
      }));
    }
    case "agent.issue.deleted": {
      const { [event.issueId]: _removed, ...restActivities } = slice.issueActivities;
      const issues = slice.issues.filter((issue) => issue.id !== event.issueId);
      const nextSlice: AgentSlice = {
        ...slice,
        issues,
        needsYouIssueCount:
          issues.length === slice.issues.length ? slice.needsYouIssueCount : countNeedsYou(issues),
        issueActivities: restActivities,
      };
      return withWork(nextSlice, event.agentId, (work) => ({
        ...work,
        issues: work.issues.filter((issue) => issue.id !== event.issueId),
      }));
    }
    case "agent.issue.activity.created": {
      const existing = slice.issueActivities[event.activity.issueId];
      if (existing === undefined) return slice;
      if (existing.some((item) => item.id === event.activity.id)) return slice;
      return {
        ...slice,
        issueActivities: cacheIssueActivities(slice.issueActivities, event.activity.issueId, [
          ...existing,
          event.activity,
        ]),
      };
    }
    case "agent.delegation.upserted": {
      const delegation = event.delegation;
      const existingParent = slice.threadDelegations[delegation.parentThreadId] ?? [];
      const pushedDelegationIds = slice.pushedDelegationIds.has(delegation.id)
        ? slice.pushedDelegationIds
        : new Set([...slice.pushedDelegationIds, delegation.id].slice(-2048));
      const nextSlice: AgentSlice = {
        ...slice,
        delegationLinks: upsertDelegationLink(slice.delegationLinks, delegation),
        threadDelegations: {
          ...slice.threadDelegations,
          [delegation.parentThreadId]: upsertById(existingParent, delegation),
        },
        pushedDelegationIds,
      };
      if (!delegation.agentId) return nextSlice;
      return withWork(nextSlice, delegation.agentId, (work) => ({
        ...work,
        delegations: upsertById(work.delegations, delegation),
      }));
    }
    case "agent.delegation.question.upserted":
      if (!event.question.agentId) return slice;
      return withWork(slice, event.question.agentId, (work) => ({
        ...work,
        questions: upsertById(work.questions, event.question, false),
      }));
    case "agent.checkin.created":
      return withWork(slice, event.checkIn.agentId, (work) => ({
        ...work,
        checkIns: upsertById(work.checkIns, event.checkIn),
      }));
    case "project.deleted":
      return removeAgents(slice, (agent) => agent.projectId === event.projectId);
    case "thread.deleted": {
      const base = removeAgents(slice, (agent) => agent.primaryThreadId === event.threadId);
      const delegationLinks = base.delegationLinks.some(
        (link) => link.parentThreadId === event.threadId || link.childThreadId === event.threadId,
      )
        ? base.delegationLinks.filter(
            (link) =>
              link.parentThreadId !== event.threadId && link.childThreadId !== event.threadId,
          )
        : base.delegationLinks;
      const threadDelegations = pruneThreadDelegationsForThread(
        base.threadDelegations,
        event.threadId,
      );
      const threadDelegationEpochs = removeKey(base.threadDelegationEpochs, event.threadId);
      const deletedThreadIds = base.deletedThreadIds.has(event.threadId)
        ? base.deletedThreadIds
        : new Set([...base.deletedThreadIds, event.threadId]);
      if (
        base === slice &&
        delegationLinks === base.delegationLinks &&
        threadDelegations === base.threadDelegations &&
        threadDelegationEpochs === base.threadDelegationEpochs &&
        deletedThreadIds === base.deletedThreadIds
      ) {
        return slice;
      }
      return {
        ...base,
        delegationLinks,
        threadDelegations,
        threadDelegationEpochs,
        deletedThreadIds,
      };
    }
    default:
      return slice;
  }
};
