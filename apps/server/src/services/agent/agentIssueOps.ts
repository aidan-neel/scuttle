import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import type {
  Agent,
  AgentIssue,
  AgentIssueActivity,
  AgentIssueActivityKind,
  AgentIssueAssignee,
  CreateIssueCommentInput,
  CreateIssueInput,
  IssueActorKind,
  SendTurnInput,
  ThreadTurn,
  TurnOrigin,
  UpdateIssueInput,
} from "@scuttle/contracts";
import { type AgentId, AgentIssueActivityId, AgentIssueId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { withUnreferencedAttachments } from "../attachmentReferences.ts";
import { pruneAttachments } from "../AttachmentService.ts";
import type * as EventBus from "../EventBus.ts";
import type * as GitService from "../GitService.ts";
import type { FetchFn } from "../gitForge/forgeHttp.ts";
import type { CommandRunner } from "../gitForge/processRunner.ts";
import { readAgentById, updateAgentRow } from "./agentStore.ts";
import { isTrackingIssue } from "./agentIssueStore.ts";
import {
  deleteIssueRow,
  insertIssueActivity,
  listAllIssues,
  listIssueActivities,
  listIssues,
  readIssueById,
  updateIssueRow,
} from "./agentWorkStore.ts";
import {
  attachIssueImages,
  issueAttachmentFiles,
  issueAttachmentIds,
  issueTurnAttachments,
} from "./agentIssueAttachments.ts";
import { insertNewIssue } from "./agentIssueCreate.ts";
import { describeStateMove } from "./agentIssueTransitions.ts";
import { buildIssueUpdatePrompt } from "./agentIssueUpdatePrompt.ts";
import { formatIssueLink } from "./agentLinks.ts";
import { AgentServiceError, notFound } from "./errors.ts";
import { dismissLinkForIssue } from "../githubSync/linkStore.ts";
import { syncForgeIssuesForAgent } from "./forgeIssues.ts";
import type { ForgeAccountStore } from "../gitForge/forgeAccounts.ts";
import { type IssueDetails, summarizeIssueDetailChanges } from "./issueChangeSummary.ts";

const assigneeEquals = (a: AgentIssueAssignee, b: AgentIssueAssignee): boolean => {
  if (a.kind !== b.kind) return false;
  if (a.kind === "agent" && b.kind === "agent") return a.agentId === b.agentId;
  return true;
};

const issueDetails = (issue: AgentIssue): IssueDetails => ({
  title: issue.title,
  description: issue.description,
  labels: issue.labels,
  dueDate: issue.dueDate,
  relatedIssueId: issue.relatedIssueId,
  externalUrl: issue.externalUrl,
  prNumber: issue.prNumber,
});

const describeAssignee = (db: Database, assignee: AgentIssueAssignee): string => {
  if (assignee.kind === "unassigned") return "Unassigned";
  if (assignee.kind === "user") return "User";
  const agent = readAgentById(db, assignee.agentId);
  return agent ? agent.name : assignee.agentId;
};

export const makeAgentIssueOps = (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly git: GitService.GitService["Service"];
  readonly runner: CommandRunner;
  readonly fetch: FetchFn;
  readonly accounts: ForgeAccountStore;
  readonly requireAgent: (agentId: AgentId) => Effect.Effect<Agent, AgentServiceError>;
  readonly sendAgentTurn: (
    agentId: AgentId,
    input: SendTurnInput,
    options?: { readonly origin?: TurnOrigin },
  ) => Effect.Effect<ThreadTurn, AgentServiceError>;
}) => {
  const { db, eventBus, git, runner, fetch, accounts, requireAgent, sendAgentTurn } = deps;

  const recordActivity = (input: {
    readonly issueId: AgentIssueId;
    readonly agentId: AgentId;
    readonly actorKind: IssueActorKind;
    readonly actorAgentId?: AgentId | undefined;
    readonly kind: AgentIssueActivityKind;
    readonly body: string;
    readonly createdAt: string;
  }): AgentIssueActivity => {
    const activity: AgentIssueActivity = {
      id: AgentIssueActivityId.make(crypto.randomUUID()),
      issueId: input.issueId,
      agentId: input.agentId,
      actorKind: input.actorKind,
      ...omitUndefined({ actorAgentId: input.actorAgentId }),
      kind: input.kind,
      body: input.body,
      createdAt: input.createdAt,
    };
    insertIssueActivity(db, activity);
    eventBus.publishSync({ kind: "agent.issue.activity.created", activity });
    return activity;
  };

  const setAgentAttention = (agentId: AgentId, summary: string, now: string): void => {
    const agent = readAgentById(db, agentId);
    if (!agent) return;
    const next: Agent = {
      ...agent,
      needsAttention: true,
      lastSummary: summary.slice(0, 220),
      updatedAt: now,
    };
    updateAgentRow(db, next);
    eventBus.publishSync({ kind: "agent.upserted", agent: next });
  };

  const clearAttentionIfResolved = (agentId: AgentId, now: string): void => {
    const agent = readAgentById(db, agentId);
    if (!agent || !agent.needsAttention) return;
    const stillNeedsYou = listIssues(db, agentId).some((i) => i.state === "needs_you");
    if (stillNeedsYou) return;
    const next: Agent = { ...agent, needsAttention: false, updatedAt: now };
    updateAgentRow(db, next);
    eventBus.publishSync({ kind: "agent.upserted", agent: next });
  };

  const notifyAgent = (targetAgentId: AgentId, input: SendTurnInput) =>
    sendAgentTurn(targetAgentId, input, { origin: "system" }).pipe(Effect.ignore);

  const requireIssue = (agentId: AgentId, issueId: AgentIssueId) => {
    const issue = readIssueById(db, agentId, issueId);
    return issue ? Effect.succeed(issue) : Effect.fail(notFound("Issue", issueId));
  };

  const attachImages = Effect.fn("AgentService.attachIssueImages")(function* (
    agentId: AgentId,
    issueId: AgentIssueId,
    ids: ReadonlyArray<string>,
  ) {
    if (ids.length === 0) return 0;
    const attached = yield* Effect.promise(() =>
      withUnreferencedAttachments(db, ids, (unreferenced) =>
        attachIssueImages(db, agentId, issueId, ids, unreferenced),
      ),
    );
    if (attached.kind === "not-found") return yield* notFound("Issue", issueId);
    if (attached.kind === "invalid") {
      return yield* new AgentServiceError({ reason: "invalid", detail: attached.detail });
    }
    return attached.added;
  });

  const listAll = () => Effect.sync(() => listAllIssues(db));

  const list = Effect.fn("AgentService.listIssues")(function* (agentId: AgentId) {
    yield* requireAgent(agentId);
    return listIssues(db, agentId);
  });

  const listActivities = Effect.fn("AgentService.listIssueActivities")(function* (
    agentId: AgentId,
    issueId: AgentIssueId,
  ) {
    yield* requireAgent(agentId);
    yield* requireIssue(agentId, issueId);
    return listIssueActivities(db, issueId);
  });

  const create = Effect.fn("AgentService.createIssue")(function* (
    agentId: AgentId,
    input: CreateIssueInput,
  ) {
    yield* requireAgent(agentId);
    const saved = yield* Effect.promise(() =>
      withUnreferencedAttachments(db, input.attachmentIds ?? [], (unreferenced) =>
        insertNewIssue(db, agentId, input, unreferenced),
      ),
    );
    if (saved.kind === "rejected") return yield* saved.error;
    const { agent, issue, actor, activity } = saved;
    eventBus.publishSync({ kind: "agent.issue.activity.created", activity });
    eventBus.publishSync({ kind: "agent.issue.upserted", issue });

    if (actor === "agent") {
      if (issue.state === "needs_you" || issue.assignee.kind === "user") {
        setAgentAttention(agent.id, `[${issue.key}] Needs you: ${issue.title}`, issue.createdAt);
      }
    } else if (input.notifyAgent !== false && issue.assignee.kind === "agent") {
      yield* notifyAgent(issue.assignee.agentId, {
        prompt: buildIssueUpdatePrompt(db, {
          issue,
          summary: "You were assigned this new issue.",
          detail: issue.description,
        }),
        ...issueTurnAttachments(issue),
      });
    }

    return issue;
  });

  const update = Effect.fn("AgentService.updateIssue")(function* (
    agentId: AgentId,
    issueId: AgentIssueId,
    input: UpdateIssueInput,
  ) {
    const agent = yield* requireAgent(agentId);
    const addedImages = yield* attachImages(agentId, issueId, input.addAttachmentIds ?? []);
    const existing = yield* requireIssue(agentId, issueId);
    const resolveOptional = <T>(incoming: T | null | undefined, current: T | undefined) =>
      incoming === undefined ? current : incoming === null ? undefined : incoming;

    const nextDueDate = resolveOptional(input.dueDate, existing.dueDate);
    const nextRelated = resolveOptional(input.relatedIssueId, existing.relatedIssueId);
    const nextExternal = resolveOptional(input.externalUrl, existing.externalUrl);
    const nextThread = resolveOptional(input.assignedThreadId, existing.assignedThreadId);
    const nextPrNum = resolveOptional(input.prNumber, existing.prNumber);
    const nextPrUrl = resolveOptional(input.prUrl, existing.prUrl);
    const nextState = input.state ?? existing.state;
    const nextPriority = input.priority ?? existing.priority;
    const nextAssignee = input.assignee ?? existing.assignee;
    const nextTitle = input.title?.trim() || existing.title;
    const nextDescription =
      input.description !== undefined ? input.description : existing.description;
    const now = new Date().toISOString();

    const updated: AgentIssue = {
      id: existing.id,
      agentId: existing.agentId,
      key: existing.key,
      link: formatIssueLink(existing.key, existing.id),
      title: nextTitle,
      description: nextDescription,
      state: nextState,
      priority: nextPriority,
      assignee: nextAssignee,
      createdBy: existing.createdBy,
      labels: input.labels ? [...input.labels] : existing.labels,
      ...omitUndefined({
        dueDate: nextDueDate,
        attachments: existing.attachments,
        relatedIssueId: nextRelated,
        commentCount: existing.commentCount,
        externalUrl: nextExternal,
        assignedThreadId: nextThread,
        prNumber: nextPrNum,
        prUrl: nextPrUrl,
      }),
      createdAt: existing.createdAt,
      updatedAt: now,
    };
    updateIssueRow(db, updated);

    const actor: IssueActorKind = input.actor ?? "user";
    const changes: string[] = [];
    const recordChange = (kind: AgentIssueActivityKind, lines: ReadonlyArray<string>) => {
      changes.push(...lines);
      recordActivity({
        issueId: updated.id,
        agentId: agent.id,
        actorKind: actor,
        actorAgentId: actor === "agent" ? agent.id : undefined,
        kind,
        body: lines.join(" "),
        createdAt: now,
      });
    };

    if (nextState !== existing.state) {
      recordChange("state_changed", [describeStateMove(existing.state, nextState)]);
    }
    if (!assigneeEquals(existing.assignee, nextAssignee)) {
      recordChange("assignee_changed", [`Assigned to ${describeAssignee(db, nextAssignee)}.`]);
    }
    if (nextPriority !== existing.priority) {
      recordChange("priority_changed", [
        `Changed priority from ${existing.priority} to ${nextPriority}.`,
      ]);
    }
    const detailChanges = summarizeIssueDetailChanges(
      issueDetails(existing),
      issueDetails(updated),
      (relatedId) => readIssueById(db, existing.agentId, relatedId)?.key,
    );
    if (detailChanges.length > 0) recordChange("updated", detailChanges);
    if (addedImages > 0) {
      recordChange("updated", [
        addedImages === 1 ? "Attached an image." : `Attached ${addedImages} images.`,
      ]);
    }

    eventBus.publishSync({ kind: "agent.issue.upserted", issue: updated });

    if (actor === "agent") {
      const escalatedState = nextState === "needs_you" && existing.state !== "needs_you";
      const handedToUser =
        nextAssignee.kind === "user" && !assigneeEquals(existing.assignee, nextAssignee);
      if (escalatedState || handedToUser) {
        setAgentAttention(agent.id, `[${updated.key}] Needs you: ${updated.title}`, now);
      }
    } else {
      if (existing.state === "needs_you" && nextState !== "needs_you") {
        clearAttentionIfResolved(agent.id, now);
      }
      const ownTrackingEdit =
        isTrackingIssue(db, existing.id) && assigneeEquals(existing.assignee, nextAssignee);
      if (input.notifyAgent !== false && changes.length > 0 && !ownTrackingEdit) {
        const targetAgentId =
          nextAssignee.kind === "agent"
            ? nextAssignee.agentId
            : existing.state === "needs_you" && nextState !== "needs_you"
              ? existing.agentId
              : null;
        if (targetAgentId !== null) {
          yield* notifyAgent(targetAgentId, {
            prompt: buildIssueUpdatePrompt(db, {
              issue: updated,
              summary: `User update: ${changes.join(" ")}`,
              ...(nextDescription !== existing.description ? { detail: nextDescription } : {}),
            }),
            ...(assigneeEquals(existing.assignee, nextAssignee) && addedImages === 0
              ? {}
              : issueTurnAttachments(updated)),
          });
        }
      }
    }

    return updated;
  });

  const addComment = Effect.fn("AgentService.addIssueComment")(function* (
    agentId: AgentId,
    issueId: AgentIssueId,
    input: CreateIssueCommentInput,
  ) {
    const agent = yield* requireAgent(agentId);
    const existing = yield* requireIssue(agentId, issueId);
    const actor: IssueActorKind = input.actor ?? "user";
    const body = input.body.trim();
    const now = new Date().toISOString();

    const activity = recordActivity({
      issueId: existing.id,
      agentId: existing.agentId,
      actorKind: actor,
      actorAgentId: actor === "agent" ? (input.actorAgentId ?? agent.id) : undefined,
      kind: "comment",
      body,
      createdAt: now,
    });

    const refreshed: AgentIssue = {
      ...existing,
      commentCount: (existing.commentCount ?? 0) + 1,
      updatedAt: now,
    };
    updateIssueRow(db, refreshed);
    eventBus.publishSync({ kind: "agent.issue.upserted", issue: refreshed });

    if (actor === "agent") {
      if (existing.state === "needs_you" || existing.assignee.kind === "user") {
        setAgentAttention(
          agent.id,
          `[${existing.key}] ${body.length > 140 ? `${body.slice(0, 137)}...` : body}`,
          now,
        );
      }
    } else {
      const targetAgentId =
        existing.assignee.kind === "agent"
          ? existing.assignee.agentId
          : existing.state === "needs_you" || existing.createdBy === "agent"
            ? existing.agentId
            : null;
      if (targetAgentId !== null) {
        yield* notifyAgent(targetAgentId, {
          prompt: buildIssueUpdatePrompt(db, {
            issue: refreshed,
            summary: "New user comment on this issue:",
            comment: body,
          }),
        });
      }
    }

    return activity;
  });

  const remove = Effect.fn("AgentService.deleteIssue")(function* (
    agentId: AgentId,
    issueId: AgentIssueId,
  ) {
    yield* requireAgent(agentId);
    const existing = yield* requireIssue(agentId, issueId);

    dismissLinkForIssue(db, issueId, new Date().toISOString());
    deleteIssueRow(db, agentId, issueId);
    eventBus.publishSync({ kind: "agent.issue.deleted", agentId, issueId });
    yield* pruneAttachments(db, issueAttachmentIds([existing]));
  });

  const listAttachmentFiles = Effect.fn("AgentService.listIssueAttachmentFiles")(function* (
    agentId: AgentId,
    issueId: AgentIssueId,
  ) {
    yield* requireAgent(agentId);
    const issue = readIssueById(db, agentId, issueId);
    return issue ? issueAttachmentFiles(db, issue) : [];
  });

  const sync = Effect.fn("AgentService.syncIssues")(function* (agentId: AgentId) {
    const agent = yield* requireAgent(agentId);
    const result = yield* syncForgeIssuesForAgent({
      db,
      git,
      runner,
      fetch,
      accounts,
      agent,
    });
    for (const issue of result.upserted) {
      eventBus.publishSync({ kind: "agent.issue.upserted", issue });
    }
    return result.all;
  });

  return {
    listAll,
    list,
    listActivities,
    listAttachmentFiles,
    create,
    update,
    addComment,
    remove,
    sync,
  };
};
