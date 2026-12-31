import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import type { PendingApproval, Thread, ThreadStatus } from "@scuttle/contracts";
import { ApprovalId, type ThreadId, type TurnId } from "@scuttle/shared/ids";
import type { HarnessEvent } from "../providers/types.ts";
import { classifyAutoPermission } from "./autoApprovalJudge.ts";
import type * as EventBus from "./EventBus.ts";
import { readGovernanceSettings } from "./governance/governanceStore.ts";
import { logRuntimeEvent } from "./runtimeLog.ts";
import type { PendingApprovalResolver } from "./turnRunner.ts";
import { insertApprovalRow } from "./turnRunnerHelpers.ts";
import { readApprovalById } from "./turnQueries.ts";

type ApprovalRequestedEvent = Extract<HarnessEvent, { readonly kind: "approval.requested" }>;

export const recordTurnApprovalRequest = (input: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly pendingApprovals: Map<string, PendingApprovalResolver>;
  readonly updateThreadStatus: (threadId: ThreadId, status: ThreadStatus) => Thread | null;
  readonly thread: Thread;
  readonly turnId: TurnId;
  readonly event: ApprovalRequestedEvent;
  readonly assistantMessageOffset: number;
}): void => {
  const { db, eventBus, pendingApprovals, updateThreadStatus, thread, turnId, event } = input;
  const approvalId = ApprovalId.make(crypto.randomUUID());
  const createdAt = new Date().toISOString();
  const approval: PendingApproval = {
    id: approvalId,
    threadId: thread.id,
    turnId,
    kind: event.approvalKind,
    assistantMessageOffset: input.assistantMessageOffset,
    title: event.title,
    ...omitUndefined({
      description: event.description || undefined,
      command: event.command || undefined,
    }),
    options: [...event.options],
    ...(event.questions ? { questions: [...event.questions] } : {}),
    status: "pending",
    createdAt,
  };

  const judged =
    thread.runtimeMode === "auto" && event.approvalKind === "permission"
      ? classifyAutoPermission({
          title: event.title,
          description: event.description,
          command: event.command,
          requestKind: event.requestKind,
          tool: event.tool,
          paths: event.paths,
          cwd: thread.cwd,
          branch: thread.branch,
          options: event.options,
          rules: readGovernanceSettings(db).rules,
        })
      : null;
  if (judged)
    logRuntimeEvent({
      event: judged.kind === "resolve" ? "approval.auto_resolved" : "approval.escalated",
      threadId: thread.id,
      approvalId,
      ...judged.policy,
    });

  if (judged?.kind === "resolve") {
    const { optionId, policy } = judged;
    const resolved: PendingApproval = {
      ...approval,
      policy,
      status: "resolved",
      selectedOptionId: optionId,
    };
    insertApprovalRow(db, resolved, { selectedOptionId: optionId, resolvedAt: createdAt });
    eventBus.publishSync({
      kind: "approval.updated",
      approval: readApprovalById(db, approvalId) ?? resolved,
    });
    event.resolve({
      optionId,
      ...(policy.verdict === "deny" ? { customText: `Blocked by policy: ${policy.reason}` } : {}),
    });
    return;
  }

  const pending: PendingApproval = judged ? { ...approval, policy: judged.policy } : approval;
  insertApprovalRow(db, pending);
  pendingApprovals.set(approvalId, {
    threadId: thread.id,
    turnId,
    resolve: event.resolve,
  });
  eventBus.publishSync({ kind: "approval.updated", approval: pending });
  updateThreadStatus(thread.id, { kind: "needs-input", approvalId });
};
