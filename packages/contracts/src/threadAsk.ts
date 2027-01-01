import { ThreadAskId, ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";

export const ThreadAskKind = Schema.Literals([
  "decision",
  "approval",
  "budget_proposal",
  "plan_review",
  "crew_escalation",
  "review_verdict",
]);
export type ThreadAskKind = typeof ThreadAskKind.Type;

export const ThreadAskStatus = Schema.Literals(["pending", "answered", "dismissed"]);
export type ThreadAskStatus = typeof ThreadAskStatus.Type;

export const ThreadAskOption = Schema.Struct({
  id: Schema.NonEmptyString,
  label: Schema.NonEmptyString,
  detail: Schema.optionalKey(Schema.String),
  recommended: Schema.optionalKey(Schema.Boolean),
});
export type ThreadAskOption = typeof ThreadAskOption.Type;

const NullableText = Schema.NullOr(Schema.String);
const askFields = {
  kind: ThreadAskKind,
  title: Schema.NonEmptyString,
  summaryBullets: Schema.Array(Schema.String).check(Schema.isMaxLength(3)),
  options: Schema.Array(ThreadAskOption),
  allowFreeText: Schema.Boolean,
};
export const ThreadAsk = Schema.Struct({
  ...askFields,
  id: ThreadAskId,
  threadId: ThreadId,
  sourceTurnId: Schema.NullOr(TurnId),
  crewThreadId: Schema.NullOr(ThreadId),
  recommendedOptionId: NullableText,
  recommendationReason: NullableText,
  status: ThreadAskStatus,
  selectedOptionId: NullableText,
  freeTextAnswer: NullableText,
  metadataJson: NullableText,
  createdAt: Schema.String,
  resolvedAt: NullableText,
});
export type ThreadAsk = typeof ThreadAsk.Type;

export const CreateThreadAskRequest = Schema.Struct({
  ...askFields,
  sourceTurnId: Schema.optionalKey(Schema.NullOr(TurnId)),
  crewThreadId: Schema.optionalKey(Schema.NullOr(ThreadId)),
  recommendedOptionId: Schema.optionalKey(NullableText),
  recommendationReason: Schema.optionalKey(NullableText),
  metadataJson: Schema.optionalKey(NullableText),
});
export type CreateThreadAskRequest = typeof CreateThreadAskRequest.Type;

export const AnswerThreadAskRequest = Schema.Struct({
  selectedOptionId: Schema.optionalKey(Schema.NonEmptyString),
  freeTextAnswer: Schema.optionalKey(Schema.NonEmptyString),
  action: Schema.Literals(["answer", "dismiss"]),
});
export type AnswerThreadAskRequest = typeof AnswerThreadAskRequest.Type;
