import type { Database } from "bun:sqlite";
import type { AgentDelegationKind, AgentModelRole } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import { readRequestStart } from "./agentBudget.ts";

const REVIEW_ROLES: ReadonlySet<AgentModelRole> = new Set(["review", "panel", "council"]);

export const isReviewRequest = (request: {
  readonly kind: AgentDelegationKind;
  readonly role: AgentModelRole;
}): boolean => request.kind === "review" || REVIEW_ROLES.has(request.role);

/** Every seat of one panel or council counts as one round. */
export const countReviewRounds = (db: Database, parentThreadId: ThreadId): number =>
  db
    .query<{ readonly total: number }, [string, string]>(
      `SELECT COUNT(DISTINCT COALESCE(batch_id, id)) AS total FROM agent_delegations
       WHERE parent_thread_id = ?1 AND created_at >= ?2
         AND (kind = 'review' OR role IN ('review', 'panel', 'council'))`,
    )
    .get(parentThreadId, readRequestStart(db, parentThreadId))?.total ?? 0;

export const reviewRoundLimitReached = (
  db: Database,
  parentThreadId: ThreadId,
  maxRounds: number | null,
): string | null => {
  if (maxRounds === null) return null;
  const used = countReviewRounds(db, parentThreadId);
  return used < maxRounds
    ? null
    : `This request already ran ${used} review rounds, the most Scuttle allows (${maxRounds}). Stop the review and fix loop: report what the reviews found and what is still open, and let the user decide the next step. The user can raise SCUTTLE_MAX_REVIEW_ROUNDS and restart Scuttle.`;
};
