import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import type {
  Agent,
  AgentIssue,
  AgentIssueActivity,
  CreateIssueInput,
  IssueActorKind,
} from "@scuttle/contracts";
import { type AgentId, AgentIssueActivityId, AgentIssueId } from "@scuttle/shared/ids";
import { resolveIssueAttachments } from "./agentIssueAttachments.ts";
import { ISSUE_STATE_LABELS } from "./agentIssueTransitions.ts";
import { formatIssueLink } from "./agentLinks.ts";
import { readAgentById } from "./agentStore.ts";
import {
  insertIssue,
  insertIssueActivity,
  nextIssueKey,
  readIssueByKey,
} from "./agentWorkStore.ts";
import { AgentServiceError } from "./errors.ts";

type NewIssue =
  | { readonly kind: "rejected"; readonly error: AgentServiceError }
  | {
      readonly kind: "inserted";
      readonly agent: Agent;
      readonly issue: AgentIssue;
      readonly actor: IssueActorKind;
      readonly activity: AgentIssueActivity;
    };

const rejected = (reason: "invalid" | "not-found", detail: string): NewIssue => ({
  kind: "rejected",
  error: new AgentServiceError({ reason, detail }),
});

/** Synchronous so the agent, key, and images it checks can't change before the insert. */
export const insertNewIssue = (
  db: Database,
  agentId: AgentId,
  input: CreateIssueInput,
  unreferenced: ReadonlySet<string>,
): NewIssue => {
  const agent = readAgentById(db, agentId);
  if (!agent) return rejected("not-found", `Agent "${agentId}" was not found.`);
  const key = input.key?.trim() || nextIssueKey(db, agent.projectId, agent.projectName);
  if (readIssueByKey(db, agent.id, key) !== null) {
    return rejected("invalid", `Issue key "${key}" already exists for this agent.`);
  }
  const resolved = resolveIssueAttachments(db, input.attachmentIds ?? [], unreferenced);
  if (resolved.kind === "invalid") return rejected("invalid", resolved.detail);

  const actor: IssueActorKind = input.actor ?? "user";
  const now = new Date().toISOString();
  const id = AgentIssueId.make(crypto.randomUUID());
  const issue: AgentIssue = {
    id,
    agentId: agent.id,
    key,
    link: formatIssueLink(key, id),
    title: input.title.trim(),
    description: input.description ?? "",
    state: input.state ?? "todo",
    priority: input.priority ?? "normal",
    assignee: input.assignee ?? { kind: "unassigned" },
    createdBy: input.createdBy ?? actor,
    labels: [...(input.labels ?? [])],
    ...(input.dueDate ? { dueDate: input.dueDate } : {}),
    ...(resolved.attachments.length > 0 ? { attachments: resolved.attachments } : {}),
    ...omitUndefined({
      relatedIssueId: input.relatedIssueId || undefined,
      externalUrl: input.externalUrl || undefined,
      prNumber: input.prNumber,
      prUrl: input.prUrl || undefined,
    }),
    createdAt: now,
    updatedAt: now,
  };

  const activity: AgentIssueActivity = {
    id: AgentIssueActivityId.make(crypto.randomUUID()),
    issueId: id,
    agentId: agent.id,
    actorKind: actor,
    ...(actor === "agent" ? { actorAgentId: agent.id } : {}),
    kind: "created",
    body: `Created issue in ${ISSUE_STATE_LABELS[issue.state]}.`,
    createdAt: now,
  };

  db.transaction(() => {
    insertIssue(db, issue);
    insertIssueActivity(db, activity);
  })();
  return { kind: "inserted", agent, issue, actor, activity };
};
