import type { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import { type AgentDelegation, isActiveDelegationStatus } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import { readInboundParent } from "../environment/remote/inboundParents.ts";
import { readThreadById } from "../threadStore.ts";
import {
  listDelegationsByKey,
  listDelegationsByParentThread,
  readDelegationByChildThreadId,
  readDelegationByDelegationId,
} from "./agentWorkStore.ts";

export const MAX_DELEGATION_DEPTH = 3;
const CREW_SCAN_LIMIT = 200;

export const isActiveDelegation = (d: AgentDelegation): boolean =>
  isActiveDelegationStatus(d.status);

/** Walks up from a thread to the top of its crew. `line` holds every thread on the way. */
const crewAncestry = (db: Database, threadId: ThreadId) => {
  const seen = new Set<string>([threadId]);
  let root = threadId;
  for (;;) {
    const parent = readDelegationByChildThreadId(db, root)?.parentThreadId;
    if (parent === undefined || seen.has(parent)) return { root, depth: seen.size - 1, line: seen };
    seen.add(parent);
    root = parent;
  }
};

/** The thread at the top of a crew, which is the thread itself when nothing delegated it. */
export const crewRoot = (db: Database, threadId: ThreadId): ThreadId =>
  crewAncestry(db, threadId).root;

/** A thread and every thread above it in its crew. */
export const crewLine = (db: Database, threadId: ThreadId): ReadonlySet<string> =>
  crewAncestry(db, threadId).line;

export const crewMemberLabel = (db: Database, threadId: ThreadId): string => {
  const own = readDelegationByChildThreadId(db, threadId);
  return own?.key ?? own?.title ?? readThreadById(db, threadId)?.title ?? "Captain";
};

export const delegationDepth = (db: Database, threadId: ThreadId): number => {
  const { root, depth } = crewAncestry(db, threadId);

  return depth + (readInboundParent(db, root)?.originDepth ?? 0);
};

export const checkDelegationDepth = (db: Database, parentThreadId: ThreadId): string | null =>
  delegationDepth(db, parentThreadId) < MAX_DELEGATION_DEPTH
    ? null
    : `Workers can nest at most ${MAX_DELEGATION_DEPTH} levels deep, and this thread is already at level ${MAX_DELEGATION_DEPTH}. Do this work here, or report it so your parent can delegate it.`;

const isCrewmate = (
  db: Database,
  callerThreadId: ThreadId,
  target: AgentDelegation,
  allowProjectMismatch: boolean,
): boolean => {
  const caller = readThreadById(db, callerThreadId);
  const child = readThreadById(db, target.childThreadId);
  if (!caller || !child) return false;
  const sameProject = caller.projectId === child.projectId;
  if (crewRoot(db, callerThreadId) === crewRoot(db, target.childThreadId))
    return allowProjectMismatch || sameProject;
  if (!sameProject) return false;
  const issueId = readDelegationByChildThreadId(db, callerThreadId)?.issueId;
  return issueId !== undefined && issueId === target.issueId;
};

/** Active delegations under a thread at any depth, nearest first. */
export const listActiveDescendants = (
  db: Database,
  threadId: ThreadId,
): ReadonlyArray<AgentDelegation> => {
  const found: AgentDelegation[] = [];
  const seen = new Set<string>([threadId]);
  let level: ReadonlyArray<ThreadId> = [threadId];
  while (level.length > 0) {
    const children = level.flatMap((id) => listDelegationsByParentThread(db, id, CREW_SCAN_LIMIT));
    found.push(...children.filter(isActiveDelegation));
    level = children.map((d) => d.childThreadId).filter((id) => !seen.has(id) && seen.add(id));
  }
  return found;
};

type CrewTarget =
  | { readonly kind: "found"; readonly delegation: AgentDelegation }
  | { readonly kind: "missing"; readonly detail: string };

/** Finds a crewmate by key, delegationId, or childThreadId, and nothing outside the caller's crew. */
export const findCrewmate = (
  db: Database,
  callerThreadId: ThreadId,
  target: string,
  options?: { readonly allowProjectMismatch?: boolean },
): CrewTarget => {
  const ref = target.trim();
  const direct =
    readDelegationByDelegationId(db, ref) ?? readDelegationByChildThreadId(db, ref) ?? undefined;
  const matches = direct ? [direct] : listDelegationsByKey(db, ref);
  const allowProjectMismatch = options?.allowProjectMismatch === true;
  const delegation = matches.find((d) => isCrewmate(db, callerThreadId, d, allowProjectMismatch));
  return delegation
    ? { kind: "found", delegation }
    : {
        kind: "missing",
        detail: `No worker "${ref}" in your crew. Pass a key, delegationId, or childThreadId from scuttle_team_list.`,
      };
};

type SharedWorktree =
  | {
      readonly kind: "shared";
      readonly worktreePath: string;
      readonly branch: string;
      readonly ownerThreadId: ThreadId;
    }
  | { readonly kind: "invalid"; readonly detail: string };

export const resolveSharedWorktree = (
  db: Database,
  input: {
    readonly callerThreadId: ThreadId;
    readonly projectId: string;
    readonly projectName: string;
    readonly target: string;
    readonly headBranch?: string | undefined;
    readonly runtime?: string | undefined;
  },
): SharedWorktree => {
  const invalid = (detail: string): SharedWorktree => ({ kind: "invalid", detail });
  if (input.headBranch)
    return invalid(
      "Pass either shareWorktreeWith or headBranch: a shared worktree keeps the branch it already has.",
    );
  if (input.runtime === "local")
    return invalid('shareWorktreeWith needs runtime "worktree". Leave runtime out.');
  const isSelf = input.target.trim().toLowerCase() === "self";
  const crewmate = isSelf
    ? null
    : findCrewmate(db, input.callerThreadId, input.target, { allowProjectMismatch: true });
  if (crewmate?.kind === "missing") return invalid(`shareWorktreeWith: ${crewmate.detail}`);
  const ownerThreadId = crewmate ? crewmate.delegation.childThreadId : input.callerThreadId;
  const owner = readThreadById(db, ThreadId.make(ownerThreadId));
  const label = isSelf ? "This thread" : `Worker "${input.target.trim()}"`;
  if (!owner || owner.projectId !== input.projectId)
    return invalid(
      `${label} belongs to project "${owner?.projectName ?? "unknown"}", not "${input.projectName}", so its worktree cannot be shared.`,
    );
  if (owner.runtime !== "worktree" || !owner.worktreePath)
    return invalid(
      `${label} does not run in a worktree, so there is none to share. Leave shareWorktreeWith out to start a new one.`,
    );
  if (!NodeFS.existsSync(owner.worktreePath))
    return invalid(
      `${label}'s worktree ${owner.worktreePath} no longer exists. Leave shareWorktreeWith out to start a new one.`,
    );
  return { kind: "shared", worktreePath: owner.worktreePath, branch: owner.branch, ownerThreadId };
};
