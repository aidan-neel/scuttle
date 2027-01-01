import { omitUndefined } from "@scuttle/shared/object";
import * as Schema from "effect/Schema";
import { parseQuestionOptions } from "./guards.ts";
import type { StdioJsonRpcProcess } from "./stdioJsonRpc.ts";
import type { ApprovalDecision, HarnessTurnInput } from "./types.ts";

const decodeApproval = Schema.decodeUnknownSync(
  Schema.Struct({
    sessionId: Schema.String,
    approvalId: Schema.String,
    currentRequirementId: Schema.Struct({ approvalId: Schema.String, sourceIndex: Schema.Number }),
    toolName: Schema.String,
    rawArgs: Schema.String,
    subject: Schema.Struct({
      command: Schema.optionalKey(Schema.String),
      path: Schema.optionalKey(Schema.String),
    }),
    availableChoices: Schema.Array(
      Schema.Struct({
        choiceId: Schema.String,
        label: Schema.String,
        decision: Schema.String,
        rulePreview: Schema.optionalKey(Schema.String),
      }),
    ),
  }),
);

const Question = Schema.Struct({
  id: Schema.String,
  header: Schema.String,
  question: Schema.String,
  options: Schema.Array(
    Schema.Struct({ label: Schema.String, description: Schema.optionalKey(Schema.String) }),
  ),
  selection: Schema.Struct({ mode: Schema.Literals(["single", "multiple"]) }),
});
const decodeQuestions = Schema.decodeUnknownSync(
  Schema.Struct({
    sessionId: Schema.String,
    userInputId: Schema.String,
    questions: Schema.NonEmptyArray(Question),
  }),
);

const museAnswer = (question: typeof Question.Type, decision: ApprovalDecision) => {
  const questionId = question.id;
  const answer = decision.answers?.[questionId] ?? decision.customText ?? decision.optionId;
  const values = typeof answer === "string" ? [answer] : answer;
  const labels = new Set(question.options.map(({ label }) => label));
  const selected = values.filter((value) => labels.has(value));
  const other = values.filter((value) => !labels.has(value)).join(", ");

  if (!selected.length) return { questionId, freeText: other };

  const choice =
    question.selection.mode === "multiple"
      ? { selectedLabels: selected }
      : { selectedLabel: selected[0] };
  return { questionId, ...choice, ...omitUndefined({ note: other || undefined }) };
};

export const handleMuseRequest = (
  rpc: StdioJsonRpcProcess,
  input: HarnessTurnInput,
  method: string,
  params: unknown,
  fail: (error: unknown) => void,
) => {
  if (input.signal.aborted) return;
  const send = (method: string, payload: object) => {
    if (input.signal.aborted) return;
    void rpc.request(method, { ...payload, commandId: Bun.randomUUIDv7() }).catch(fail);
  };

  if (method === "approval/request") {
    const request = decodeApproval(params);
    const { approvalId, sessionId, availableChoices, subject, currentRequirementId } = request;
    input.emit({
      kind: "approval.requested",
      approvalKind: "permission",
      requestId: approvalId,
      title: request.toolName,
      description: subject.path ?? request.rawArgs,
      ...omitUndefined({ command: subject.command }),
      tool: request.toolName,
      ...(subject.path ? { paths: [subject.path] } : {}),
      options: availableChoices.map((choice) => ({
        id: choice.choiceId,
        label: choice.label,
        ...omitUndefined({ description: choice.rulePreview }),
      })),
      resolve: (decision) => {
        const selected = availableChoices.find((choice) => choice.choiceId === decision.optionId);
        const denied = availableChoices.find(
          (choice) => choice.decision === "denied" || choice.decision === "abort",
        );
        const choice = decision.dismissed ? denied : (selected ?? denied);
        if (!choice) return fail(new Error("Muse provided no rejection choice for this approval."));
        send("approval/decide", {
          approvalId,
          sessionId,
          requirementId: currentRequirementId,
          choiceId: choice.choiceId,
        });
      },
    });
    return;
  }

  if (method !== "userInput/request") throw new Error(`Unsupported Muse request: ${method}`);
  const { sessionId, userInputId, questions } = decodeQuestions(params);
  const first = questions[0];
  input.emit({
    kind: "approval.requested",
    approvalKind: "question",
    requestId: userInputId,
    title: first.header || "Muse needs your input",
    description: first.question,
    options: parseQuestionOptions(first.options),
    questions: questions.map((q) => ({
      id: q.id,
      header: q.header,
      question: q.question,
      options: parseQuestionOptions(q.options),
      multiSelect: q.selection.mode === "multiple",
      allowCustom: true,
    })),
    resolve: (decision) => {
      if (decision.dismissed) return send("userInput/cancel", { sessionId, userInputId });
      const answers = questions.map((question) => museAnswer(question, decision));
      send("userInput/answer", { sessionId, userInputId, answers });
    },
  });
};
