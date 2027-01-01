import type {
  ApprovalOption,
  PendingApproval,
  RespondApprovalInput,
  UserInputQuestion,
} from "@scuttle/contracts";
import {
  buildRespondInput,
  createFlow,
  normalizeApprovalQuestions,
  setCustomAnswer,
  toggleOption,
  updateDraft,
} from "@/components/thread/questionModel.ts";

const RECOMMENDED = /\s*\(recommended\)\s*$/i;

/** A question one press can answer: a single question with one choice. */
export const singleChoice = (approval: PendingApproval): UserInputQuestion | null => {
  const questions = normalizeApprovalQuestions(approval);
  const [question] = questions;
  if (question === undefined || questions.length !== 1 || question.multiSelect === true) {
    return null;
  }
  return question;
};

export const optionLabel = (option: ApprovalOption): string =>
  option.label.replace(RECOMMENDED, "");

/** Only an option the agent marked itself: the inbox never picks a default for the reader. */
export const recommendedAnswer = (
  approval: PendingApproval,
): { readonly optionId: string; readonly label: string } | null => {
  const option = singleChoice(approval)?.options.find((item) => RECOMMENDED.test(item.label));
  return option === undefined ? null : { optionId: option.id, label: optionLabel(option) };
};

export const answerWithOption = (
  approval: PendingApproval,
  question: UserInputQuestion,
  optionId: string,
): RespondApprovalInput => {
  const flow = updateDraft(createFlow([question]), 0, (draft) =>
    toggleOption(question, draft, optionId),
  );
  return buildRespondInput(approval, [question], flow);
};

export const answerWithText = (
  approval: PendingApproval,
  question: UserInputQuestion,
  text: string,
): RespondApprovalInput => {
  const flow = updateDraft(createFlow([question]), 0, (draft) =>
    setCustomAnswer(question, draft, text),
  );
  return buildRespondInput(approval, [question], flow);
};
