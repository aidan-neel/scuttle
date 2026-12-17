import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import type { PendingApproval, Thread, ThreadStatus } from "@scuttle/contracts";
import { ApprovalId, type ThreadId, type TurnId } from "@scuttle/shared/ids";
import type { HarnessEvent } from "../providers/types.ts";
import { classifyAutoPermission } from "./autoApprovalJudge.ts";
import type * as EventBus from "./EventBus.ts";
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

  if (thread.runtimeMode === "auto" && event.approvalKind === "permission") {
    const verdict = classifyAutoPermission({
      title: event.title,
      ...omitUndefined({
        description: event.description || undefined,
        command: event.command || undefined,
      }),
      cwd: thread.cwd,
      options: event.options,
    });
    if (verdict.kind === "allow") {
      const resolved: PendingApproval = {
        ...approval,
        status: "resolved",
        selectedOptionId: verdict.optionId,
      };
      insertApprovalRow(db, resolved, {
        selectedOptionId: verdict.optionId,
        resolvedAt: createdAt,
      });
      logRuntimeEvent({
        event: "approval.auto_resolved",
        threadId: thread.id,
        approvalId,
        reason: verdict.reason,
      });
      eventBus.publishSync({
        kind: "approval.updated",
        approval: readApprovalById(db, approvalId) ?? resolved,
      });
      event.resolve({ optionId: verdict.optionId });
      return;
    }
  }

  insertApprovalRow(db, approval);
  pendingApprovals.set(approvalId, {
    threadId: thread.id,
    turnId,
    resolve: event.resolve,
  });
  eventBus.publishSync({ kind: "approval.updated", approval });
  updateThreadStatus(thread.id, { kind: "needs-input", approvalId });
};
