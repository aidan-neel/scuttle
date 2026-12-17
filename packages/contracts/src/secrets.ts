import { ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";

export const SECRET_VALUE_MAX_LENGTH = 16_384;
const SecretValue = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(SECRET_VALUE_MAX_LENGTH),
);

export const VaultSecretId = Schema.String.check(Schema.isUUID(4)).pipe(
  Schema.brand("VaultSecretId"),
);
export type VaultSecretId = typeof VaultSecretId.Type;

export const VAULT_NAME_PATTERN = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,119}$/;
export const VaultName = Schema.String.check(Schema.isPattern(VAULT_NAME_PATTERN));
export const normalizeVaultName = (name: string) => name.trim().toUpperCase();
const VaultLabel = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120));
const VaultMetadata = Schema.Struct({
  name: VaultName,
  label: Schema.optionalKey(VaultLabel),
});

export const SaveSecretInput = Schema.Struct({ ...VaultMetadata.fields, secret: SecretValue });
export type SaveSecretInput = typeof SaveSecretInput.Type;

export const SavedSecretSummary = Schema.Struct({
  id: VaultSecretId,
  name: VaultName,
  label: VaultLabel,
  masked: Schema.String.check(Schema.isPattern(/^••••(?:[\s\S]{4})?$/u)),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  lastUsedAt: Schema.NullOr(Schema.String),
});
export type SavedSecretSummary = typeof SavedSecretSummary.Type;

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
  suggestedKey: Schema.optionalKey(VaultName),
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
    secret: SecretValue,
    saveToVault: Schema.optionalKey(VaultMetadata),
  }),
  Schema.Struct({ type: Schema.Literal("vault"), vaultSecretId: VaultSecretId }),
  Schema.Struct({ type: Schema.Literal("decline") }),
]);
export type AnswerSecretRequestInput = typeof AnswerSecretRequestInput.Type;

export const SecretRequestUpdatedEvent = Schema.Struct({
  kind: Schema.Literals(["secret.request.updated"]),
  request: SecretRequest,
});
