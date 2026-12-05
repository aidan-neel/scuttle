import type { ServerPushEvent } from "@scuttle/contracts";
import type { QuestionFlow } from "./questionModel.ts";

const QUESTION_DRAFT_LIMIT = 32;

const drafts = new Map<string, QuestionFlow>();

export const readQuestionDraft = (approvalId: string): QuestionFlow | undefined =>
  drafts.get(approvalId);

export const saveQuestionDraft = (approvalId: string, flow: QuestionFlow): void => {
  drafts.delete(approvalId);
  drafts.set(approvalId, flow);

  for (const oldest of drafts.keys()) {
    if (drafts.size <= QUESTION_DRAFT_LIMIT) break;
    drafts.delete(oldest);
  }
};

export const forgetQuestionDraft = (approvalId: string): void => {
  drafts.delete(approvalId);
};

export const forgetResolvedQuestionDraft = (event: ServerPushEvent): void => {
  if (event.kind === "approval.updated" && event.approval.status !== "pending") {
    forgetQuestionDraft(event.approval.id);
  }
};
