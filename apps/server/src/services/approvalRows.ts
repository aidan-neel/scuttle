import { omitUndefined } from "@scuttle/shared/object";
import {
  ApprovalOption,
  type PendingApproval,
  PolicyDecision,
  RunBudgetPause,
  UserInputAnswers,
  UserInputQuestion,
} from "@scuttle/contracts";
import { ApprovalId, ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { safeJsonParse } from "./rowDecoders.ts";

export interface ApprovalRow {
  readonly id: string;
  readonly thread_id: string;
  readonly turn_id: string;
  readonly kind: string;
  readonly title: string;
  readonly description: string | null;
  readonly command: string | null;
  readonly options_json: string;
  readonly questions_json?: string | null;
  readonly assistant_message_offset: number | null;
  readonly status: string;
  readonly selected_option_id: string | null;
  readonly answers_json?: string | null;
  readonly dismissed?: number | null;
  readonly created_at: string;
  readonly policy_json?: string | null;
  readonly budget_json?: string | null;
}

const decodeApprovalOptions = Schema.decodeUnknownOption(Schema.Array(ApprovalOption));
const decodeUserInputQuestions = Schema.decodeUnknownOption(Schema.Array(UserInputQuestion));
const decodeUserInputAnswers = Schema.decodeUnknownOption(UserInputAnswers);
const decodePolicy = Schema.decodeUnknownOption(Schema.fromJsonString(PolicyDecision));
export const decodeBudget = Schema.decodeUnknownOption(Schema.fromJsonString(RunBudgetPause));

export const rowToApproval = (row: ApprovalRow): PendingApproval => {
  const optionsOpt = decodeApprovalOptions(safeJsonParse(row.options_json));
  const questionsOpt = row.questions_json
    ? decodeUserInputQuestions(safeJsonParse(row.questions_json))
    : null;
  const answersOpt = row.answers_json
    ? decodeUserInputAnswers(safeJsonParse(row.answers_json))
    : null;
  const policy = decodePolicy(row.policy_json);
  const budget = decodeBudget(row.budget_json);
  return {
    id: ApprovalId.make(row.id),
    threadId: ThreadId.make(row.thread_id),
    turnId: TurnId.make(row.turn_id),
    kind: row.kind === "question" ? "question" : "permission",
    title: row.title,
    ...omitUndefined({
      assistantMessageOffset: row.assistant_message_offset ?? undefined,
      description: row.description || undefined,
      command: row.command || undefined,
    }),
    options: optionsOpt._tag === "Some" ? [...optionsOpt.value] : [],
    ...(questionsOpt && questionsOpt._tag === "Some" ? { questions: [...questionsOpt.value] } : {}),
    status: row.status === "resolved" ? "resolved" : "pending",
    ...(row.selected_option_id ? { selectedOptionId: row.selected_option_id } : {}),
    ...(answersOpt && answersOpt._tag === "Some" ? { answers: answersOpt.value } : {}),
    ...(row.dismissed === 1 ? { dismissed: true } : {}),
    createdAt: row.created_at,
    ...(policy._tag === "Some" ? { policy: policy.value } : {}),
    ...(budget._tag === "Some" ? { budget: budget.value } : {}),
  };
};
