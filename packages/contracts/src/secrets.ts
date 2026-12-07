import { ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";

export const SECRET_VALUE_MAX_LENGTH = 16_384;

export const SecretRequestId = Schema.String.check(Schema.isMinLength(1)).pipe(
  Schema.brand("SecretRequestId"),
);
export type SecretRequestId = typeof SecretRequestId.Type;

export const SecretDelivery = Schema.Literals(["secretRef", "file"]);
export type SecretDelivery = typeof SecretDelivery.Type;

export const SecretRequestStatus = Schema.Literals(["pending", "saved", "declined", "expired"]);
export type SecretRequestStatus = typeof SecretRequestStatus.Type;

export const SecretRequest = Schema.Struct({
  id: SecretRequestId,
  threadId: ThreadId,
  label: Schema.String,
  reason: Schema.String,
  placeholder: Schema.optionalKey(Schema.String),
  url: Schema.optionalKey(Schema.String),
  delivery: SecretDelivery,
  status: SecretRequestStatus,
  createdAt: Schema.String,
  expiresAt: Schema.String,
});
export type SecretRequest = typeof SecretRequest.Type;

export const AnswerSecretRequestInput = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("secret"),
    secret: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(SECRET_VALUE_MAX_LENGTH)),
  }),
  Schema.Struct({ type: Schema.Literal("decline") }),
]);
export type AnswerSecretRequestInput = typeof AnswerSecretRequestInput.Type;

export const SecretRequestUpdatedEvent = Schema.Struct({
  kind: Schema.Literals(["secret.request.updated"]),
  request: SecretRequest,
});
