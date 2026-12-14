import type { Database } from "bun:sqlite";
import type { Agent, AgentIssue } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import type * as EventBus from "../EventBus.ts";
import { insertNewIssue } from "./agentIssueCreate.ts";
import { markTrackingIssue } from "./agentIssueStore.ts";
import type { AgentServiceError } from "./errors.ts";

export const TRACKING_DESCRIPTION_LIMIT = 4_000;

export interface TrackingIssue {
  readonly issue: () => AgentIssue | AgentServiceError;
}

export const trackingDescription = (brief: string): string => {
  const chars = Array.from(brief.trim());
  if (chars.length <= TRACKING_DESCRIPTION_LIMIT) return chars.join("");
  return `${chars.slice(0, TRACKING_DESCRIPTION_LIMIT).join("").trimEnd()}\n\n…`;
};

/**
 * The issue that tracks a captain's worker when it names none. Only the agent's own thread gets
 * one, so a worker's scouts and helpers don't flood the board. The issue is inserted on first use
 * and reused after, so every seat of a panel or council round shares it.
 */
export const makeTrackingIssue = (
  db: Database,
  eventBus: EventBus.EventBus["Service"],
  request: {
    readonly agent: Agent | null;
    readonly parentThreadId: ThreadId;
    readonly title: string;
    readonly brief: string;
  },
): TrackingIssue | null => {
  const { agent } = request;
  if (agent === null || request.parentThreadId !== agent.primaryThreadId) return null;
  let created: AgentIssue | null = null;
  const issue = () => {
    if (created !== null) return created;
    const saved = db.transaction(() => {
      const inserted = insertNewIssue(
        db,
        agent.id,
        {
          title: request.title.trim() || "Delegated task",
          description: trackingDescription(request.brief),
          state: "todo",
          assignee: { kind: "agent", agentId: agent.id },
          actor: "agent",
        },
        new Set(),
      );
      if (inserted.kind === "inserted") markTrackingIssue(db, inserted.issue.id);
      return inserted;
    })();
    if (saved.kind === "rejected") return saved.error;
    eventBus.publishSync({ kind: "agent.issue.activity.created", activity: saved.activity });
    eventBus.publishSync({ kind: "agent.issue.upserted", issue: saved.issue });
    created = saved.issue;
    return created;
  };
  return { issue };
};
