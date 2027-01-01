import type { ScuttlePlatformApi } from "@scuttle/client-runtime";
import type { RespondApprovalInput } from "@scuttle/contracts";
import { mergeAvailability } from "@/components/pulls/pullMergeState.ts";
import { statusSummary } from "@/components/pulls/pullRequestGroups.ts";
import type { ReviewStore } from "@/components/reviews/reviewStore.ts";
import { approvalActions } from "@/components/thread/approvalOptions.ts";
import { normalizeApprovalQuestions } from "@/components/thread/questionModel.ts";
import type { WorkspaceActions } from "@/lib/workspace.tsx";
import type { ApprovalItem, FailedItem, InboxItem, PullItem } from "./inboxModel.ts";
import type { InboxSources } from "./inboxSources.ts";
import { answerWithOption, answerWithText, recommendedAnswer } from "./questionAnswer.ts";

/** `settled` items leave the list at once; `hidden` ones stay hidden until they ask something new. */
export type VerdictOutcome = "settled" | "hidden";

export type VerdictRequest =
  | { readonly kind: "approve" }
  | { readonly kind: "retry" }
  | { readonly kind: "reject" }
  | { readonly kind: "steer"; readonly text: string }
  | { readonly kind: "answer"; readonly input: RespondApprovalInput };

export interface VerdictDeps {
  readonly actions: Pick<
    WorkspaceActions,
    | "respondApproval"
    | "sendTurn"
    | "settleThread"
    | "updateIssue"
    | "createIssueComment"
    | "loadThreadDetail"
  >;
  readonly platformApi: () => Promise<Pick<ScuttlePlatformApi, "readPr" | "mergePr">>;
  readonly reviews: Pick<ReviewStore, "rerun">;
  readonly sources: InboxSources;
}

const unsupported = (): never => {
  throw new Error("This item can’t take that answer.");
};

const respondWith = (
  item: ApprovalItem,
  role: "approve" | "deny",
  { actions }: VerdictDeps,
): Promise<unknown> => {
  const optionId = approvalActions(item.approval.options).find((a) => a.role === role)?.option.id;
  if (optionId === undefined) return unsupported();
  return actions.respondApproval(item.thread.id, item.approval.id, { optionId });
};

const mergePull = async (item: PullItem, { platformApi }: VerdictDeps) => {
  const api = await platformApi();
  const { projectId, pull } = item.entry;
  // The list can be minutes old, so the merge reads the pull request again and pins what it saw.
  const facts = await api.readPr({ projectId, number: pull.number });
  const ready = mergeAvailability(facts);
  if (ready.kind === "blocked") throw new Error(ready.reason);
  if (ready.kind !== "ready") throw new Error("This pull request is no longer open.");
  await api.mergePr({
    projectId,
    url: pull.url,
    expectedHeadSha: ready.headSha,
    method: "squash",
    ...(ready.auto ? { auto: true } : {}),
  });
};

const retryFailed = async (item: FailedItem, { actions }: VerdictDeps) => {
  const detail = await actions.loadThreadDetail(item.thread.id);
  const turn = detail.turns.findLast((candidate) => candidate.userMessage.trim().length > 0);
  await actions.sendTurn(item.thread.id, {
    prompt: turn?.userMessage ?? "Continue.",
    ...(turn?.attachments === undefined ? {} : { attachments: turn.attachments }),
    ...(turn?.promptChips === undefined ? {} : { promptChips: turn.promptChips }),
  });
};

const approve = async (item: InboxItem, deps: VerdictDeps): Promise<VerdictOutcome> => {
  switch (item.kind) {
    case "approval":
      await respondWith(item, "approve", deps);
      return "settled";
    case "question": {
      const [question] = normalizeApprovalQuestions(item.approval);
      const answer = recommendedAnswer(item.approval);
      if (question === undefined || answer === null) return unsupported();
      const input = answerWithOption(item.approval, question, answer.optionId);
      await deps.actions.respondApproval(item.thread.id, item.approval.id, input);
      return "settled";
    }
    case "issue":
      await deps.actions.updateIssue(item.issue.agentId, item.issue.id, { state: "in_progress" });
      return "settled";
    case "pull":
      await mergePull(item, deps);
      return "hidden";
    case "budget":
      if (deps.sources.budget === null) return unsupported();
      await deps.sources.budget.resume(item.pause);
      return "settled";
    default:
      return unsupported();
  }
};

const retry = async (item: InboxItem, deps: VerdictDeps): Promise<VerdictOutcome> => {
  switch (item.kind) {
    case "failed":
      await retryFailed(item, deps);
      return "settled";
    case "review":
      await deps.reviews.rerun(item.review.id, item.review.mode);
      return "settled";
    case "pull": {
      if (item.thread === undefined) return unsupported();
      const { number } = item.entry.pull;
      await deps.actions.sendTurn(item.thread.id, {
        prompt: `Pull request #${number} is not ready to merge: ${statusSummary(item.entry.pull)}. Fix it and push.`,
      });
      return "hidden";
    }
    default:
      return unsupported();
  }
};

const reject = async (item: InboxItem, deps: VerdictDeps): Promise<VerdictOutcome> => {
  switch (item.kind) {
    case "approval":
      await respondWith(item, "deny", deps);
      return "settled";
    case "question":
      await deps.actions.respondApproval(item.thread.id, item.approval.id, { dismissed: true });
      return "settled";
    case "issue":
      await deps.actions.updateIssue(item.issue.agentId, item.issue.id, { state: "canceled" });
      return "settled";
    case "budget":
      await deps.actions.respondApproval(item.thread.id, item.pause.approval.id, {
        dismissed: true,
      });
      return "settled";
    case "failed":
      await deps.actions.settleThread(item.thread.id, true);
      return "settled";
    default:
      return "hidden";
  }
};

const steer = async (item: InboxItem, text: string, deps: VerdictDeps): Promise<VerdictOutcome> => {
  const prompt = text.trim();
  if (prompt.length === 0) return unsupported();
  switch (item.kind) {
    case "approval":
      await respondWith(item, "deny", deps);
      await deps.actions.sendTurn(item.thread.id, { prompt, mode: "steer" });
      return "settled";
    case "question":
    case "budget": {
      const approval = item.kind === "budget" ? item.pause.approval : item.approval;
      const [question] = normalizeApprovalQuestions(approval);
      if (question === undefined) return unsupported();
      const input = answerWithText(approval, question, prompt);
      await deps.actions.respondApproval(item.thread.id, approval.id, input);
      return "settled";
    }
    case "issue": {
      const { agentId, id } = item.issue;
      await deps.actions.createIssueComment(agentId, id, { body: prompt });
      // The comment already told the agent, so the state change stays quiet.
      await deps.actions.updateIssue(agentId, id, { state: "in_progress", notifyAgent: false });
      return "settled";
    }
    case "failed":
      await deps.actions.sendTurn(item.thread.id, { prompt });
      return "settled";
    case "pull":
      if (item.thread === undefined) return unsupported();
      await deps.actions.sendTurn(item.thread.id, { prompt });
      return "hidden";
    default:
      return unsupported();
  }
};

export const runVerdict = async (
  item: InboxItem,
  request: VerdictRequest,
  deps: VerdictDeps,
): Promise<VerdictOutcome> => {
  switch (request.kind) {
    case "approve":
      return approve(item, deps);
    case "retry":
      return retry(item, deps);
    case "reject":
      return reject(item, deps);
    case "steer":
      return steer(item, request.text, deps);
    case "answer":
      if (item.kind !== "question") return unsupported();
      await deps.actions.respondApproval(item.thread.id, item.approval.id, request.input);
      return "settled";
  }
};
