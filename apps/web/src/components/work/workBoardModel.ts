import {
  type Agent,
  type AgentIssue,
  type DelegationLink,
  isActiveDelegationStatus,
  type Thread,
} from "@scuttle/contracts";
import { isOpenWorker, workerRing } from "@/components/agents/crewStatus.ts";
import type { RingStatus } from "@/components/ui/StatusRing.tsx";
import { compareIsoDesc } from "@/lib/collections.ts";

export type WorkLane = "queued" | "building" | "review" | "blocked" | "done";

export const WORK_LANES: ReadonlyArray<{ readonly id: WorkLane; readonly label: string }> = [
  { id: "queued", label: "Queued" },
  { id: "building", label: "Building" },
  { id: "review", label: "Needs review" },
  { id: "blocked", label: "Blocked" },
  { id: "done", label: "Done" },
];

export const LANE_RING: Record<WorkLane, RingStatus> = {
  queued: "queued",
  building: "working",
  review: "ready",
  blocked: "needs-input",
  done: "done",
};

export interface WorkCrewMember {
  readonly threadId: string;
  readonly title: string;
  readonly ring: RingStatus;
}

interface WorkCardBase {
  readonly id: string;
  readonly title: string;
  readonly lane: WorkLane;
  /** Why a blocked card is blocked, or null when the lane says enough. */
  readonly reason: string | null;
  readonly projectName: string | null;
  readonly owner: Agent | null;
  readonly crew: ReadonlyArray<WorkCrewMember>;
  readonly updatedAt: string;
}

export type WorkCard = WorkCardBase &
  (
    | { readonly kind: "issue"; readonly issue: AgentIssue; readonly thread: Thread | null }
    | { readonly kind: "thread"; readonly thread: Thread }
  );

export interface WorkFacts {
  readonly agents: ReadonlyArray<Agent>;
  readonly issues: ReadonlyArray<AgentIssue>;
  readonly threads: ReadonlyArray<Thread>;
  readonly links: ReadonlyArray<DelegationLink>;
  readonly nowMs: number;
}

const DONE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

const ISSUE_LANE: Record<Exclude<AgentIssue["state"], "canceled">, WorkLane> = {
  needs_you: "blocked",
  waiting: "blocked",
  in_review: "review",
  in_progress: "building",
  todo: "queued",
  backlog: "queued",
  done: "done",
};

const crewRing = (link: DelegationLink, child: Thread | undefined): RingStatus => {
  const active = isActiveDelegationStatus(link.status);
  if (active && child?.status.kind === "error") return "failed";
  return workerRing(link, active && child?.status.kind === "needs-input");
};

const crewOf = (threadId: string, { links, threads }: WorkFacts): ReadonlyArray<WorkCrewMember> =>
  links
    .filter((link) => link.parentThreadId === threadId && isOpenWorker(link))
    .map((link) => ({
      threadId: link.childThreadId,
      title: link.title,
      ring: crewRing(
        link,
        threads.find((thread) => thread.id === link.childThreadId),
      ),
    }));

interface Placement {
  readonly lane: WorkLane;
  readonly reason: string | null;
}

/** What the live run says about a change, which outranks the state someone last filed it under. */
const livePlacement = (
  thread: Thread | null,
  crew: ReadonlyArray<WorkCrewMember>,
): Placement | null => {
  if (thread?.status.kind === "needs-input") return { lane: "blocked", reason: "Needs you" };
  if (thread?.status.kind === "error") return { lane: "blocked", reason: "Failed" };
  if (crew.some(({ ring }) => ring === "needs-input")) {
    return { lane: "blocked", reason: "Crew needs you" };
  }
  if (thread?.status.kind === "running" || crew.some(({ ring }) => ring === "working")) {
    return { lane: "building", reason: null };
  }
  if (crew.some(({ ring }) => ring === "failed")) {
    return { lane: "blocked", reason: "Crew failed" };
  }
  if (crew.some(({ ring }) => ring === "ready")) return { lane: "review", reason: null };
  if (crew.some(({ ring }) => ring === "queued")) return { lane: "queued", reason: null };
  return null;
};

const ISSUE_REASON: Partial<Record<AgentIssue["state"], string>> = {
  needs_you: "Needs you",
  waiting: "Waiting",
};

const isRecent = (iso: string, nowMs: number) => nowMs - Date.parse(iso) <= DONE_WINDOW_MS;

const issueCard = (issue: AgentIssue, facts: WorkFacts): WorkCard | null => {
  if (issue.state === "canceled") return null;
  const lane = ISSUE_LANE[issue.state];
  if (lane === "done" && !isRecent(issue.updatedAt, facts.nowMs)) return null;
  const thread = facts.threads.find(({ id }) => id === issue.assignedThreadId) ?? null;
  const lead = facts.agents.find(({ id }) => id === issue.agentId);
  const assignee = issue.assignee;
  const owner =
    assignee.kind === "agent" ? facts.agents.find(({ id }) => id === assignee.agentId) : undefined;
  // An agent's own chat runs many issues, so its live state says nothing about this one.
  const own = thread !== null && !facts.agents.some((agent) => agent.primaryThreadId === thread.id);
  const crew = own ? crewOf(thread.id, facts) : [];
  const live = lane === "done" || !own ? null : livePlacement(thread, crew);

  return {
    kind: "issue",
    id: `issue:${issue.id}`,
    title: issue.title,
    issue,
    thread: own ? thread : null,
    lane: live?.lane ?? lane,
    reason: live === null ? (ISSUE_REASON[issue.state] ?? null) : live.reason,
    projectName: thread?.projectName ?? lead?.projectName ?? null,
    owner: owner ?? lead ?? null,
    crew,
    updatedAt: issue.updatedAt,
  };
};

const restingPlacement = (thread: Thread, isAgent: boolean, nowMs: number): Placement | null => {
  if (thread.settledAt !== undefined) {
    return isRecent(thread.settledAt, nowMs) ? { lane: "done", reason: null } : null;
  }
  return thread.runtime === "worktree" && !isAgent ? { lane: "review", reason: null } : null;
};

const threadCard = (thread: Thread, facts: WorkFacts): WorkCard | null => {
  if (thread.archivedAt !== undefined) return null;
  const owner = facts.agents.find((agent) => agent.primaryThreadId === thread.id) ?? null;
  const crew = crewOf(thread.id, facts);
  const placement =
    livePlacement(thread, crew) ?? restingPlacement(thread, owner !== null, facts.nowMs);
  if (placement === null) return null;

  return {
    kind: "thread",
    id: `thread:${thread.id}`,
    title: thread.title,
    thread,
    ...placement,
    projectName: thread.projectName,
    owner,
    crew,
    updatedAt: thread.updatedAt,
  };
};

const matches = (card: WorkCard, query: string) =>
  [card.title, card.projectName, card.owner?.name, card.thread?.branch].some((text) =>
    text?.toLowerCase().includes(query),
  );

/** One card per change: an issue takes in its thread, and a thread takes in its crew. */
export const buildWorkBoard = (
  facts: WorkFacts,
  query = "",
): Readonly<Record<WorkLane, ReadonlyArray<WorkCard>>> => {
  const issues = facts.issues.flatMap((issue) => issueCard(issue, facts) ?? []);
  const claimed = new Set(issues.map((card) => card.thread?.id));
  const threads = facts.threads
    .filter(
      (thread) => thread.worker === undefined && thread.spawned !== true && !claimed.has(thread.id),
    )
    .flatMap((thread) => threadCard(thread, facts) ?? []);
  const wanted = query.trim().toLowerCase();
  const cards = [...issues, ...threads]
    .filter((card) => wanted.length === 0 || matches(card, wanted))
    .toSorted((a, b) => compareIsoDesc(a.updatedAt, b.updatedAt));
  const inLane = (lane: WorkLane) => cards.filter((card) => card.lane === lane);

  return {
    queued: inLane("queued"),
    building: inLane("building"),
    review: inLane("review"),
    blocked: inLane("blocked"),
    done: inLane("done"),
  };
};
