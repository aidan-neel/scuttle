import { ProviderId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";

export const ProviderLoginSessionId = Schema.String.check(Schema.isMinLength(1)).pipe(
  Schema.brand("ProviderLoginSessionId"),
);
export type ProviderLoginSessionId = typeof ProviderLoginSessionId.Type;

export const ProviderLoginMethod = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("cli"), command: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("terminal"), command: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("none") }),
]);
export type ProviderLoginMethod = typeof ProviderLoginMethod.Type;

export const ProviderApiKeySpec = Schema.Struct({
  label: Schema.String,
  placeholder: Schema.String,
  docsUrl: Schema.String,
});
export type ProviderApiKeySpec = typeof ProviderApiKeySpec.Type;

export const ProviderAuthCapabilities = Schema.Struct({
  login: ProviderLoginMethod,
  apiKey: Schema.NullOr(ProviderApiKeySpec),
  signOut: Schema.Boolean,
  installCommand: Schema.NullOr(Schema.String),
});
export type ProviderAuthCapabilities = typeof ProviderAuthCapabilities.Type;

export const ProviderAuthStatus = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("checking") }),
  Schema.Struct({ kind: Schema.Literal("disabled") }),
  Schema.Struct({ kind: Schema.Literal("not_installed") }),
  Schema.Struct({ kind: Schema.Literal("error"), message: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("signed_out") }),
  Schema.Struct({
    kind: Schema.Literal("connected"),
    method: Schema.Literals(["account", "api_key"]),
    account: Schema.NullOr(Schema.String),
  }),
]);
export type ProviderAuthStatus = typeof ProviderAuthStatus.Type;

export const ProviderApiKeySummary = Schema.Struct({
  masked: Schema.String,
  savedAt: Schema.String,
});
export type ProviderApiKeySummary = typeof ProviderApiKeySummary.Type;

export const ProviderLoginFailureReason = Schema.Literals([
  "spawn",
  "exited",
  "timeout",
  "not_authenticated",
]);
export type ProviderLoginFailureReason = typeof ProviderLoginFailureReason.Type;

export const ProviderLoginState = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("starting") }),
  Schema.Struct({
    kind: Schema.Literal("awaiting_user"),
    url: Schema.NullOr(Schema.String),
    code: Schema.NullOr(Schema.String),
    acceptsCode: Schema.Boolean,
    message: Schema.String,
  }),
  Schema.Struct({ kind: Schema.Literal("verifying") }),
  Schema.Struct({ kind: Schema.Literal("connected") }),
  Schema.Struct({
    kind: Schema.Literal("failed"),
    reason: ProviderLoginFailureReason,
    message: Schema.String,
  }),
  Schema.Struct({ kind: Schema.Literal("cancelled") }),
]);
export type ProviderLoginState = typeof ProviderLoginState.Type;

export const ProviderLoginSession = Schema.Struct({
  id: ProviderLoginSessionId,
  providerId: ProviderId,
  startedAt: Schema.String,
  expiresAt: Schema.String,
  state: ProviderLoginState,
});
export type ProviderLoginSession = typeof ProviderLoginSession.Type;

export const ProviderAuthInfo = Schema.Struct({
  providerId: ProviderId,
  capabilities: ProviderAuthCapabilities,
  status: ProviderAuthStatus,
  apiKey: Schema.NullOr(ProviderApiKeySummary),
  login: Schema.NullOr(ProviderLoginSession),
});
export type ProviderAuthInfo = typeof ProviderAuthInfo.Type;

export const SaveProviderApiKeyInput = Schema.Struct({
  apiKey: Schema.String.check(Schema.isBetweenLength(8, 512)),
});
export type SaveProviderApiKeyInput = typeof SaveProviderApiKeyInput.Type;

export const StartProviderLoginInput = Schema.Struct({
  remote: Schema.optionalKey(Schema.Boolean),
});
export type StartProviderLoginInput = typeof StartProviderLoginInput.Type;

export const SubmitProviderLoginCodeInput = Schema.Struct({
  code: Schema.String.check(Schema.isBetweenLength(1, 2048)),
});
export type SubmitProviderLoginCodeInput = typeof SubmitProviderLoginCodeInput.Type;

export const SaveProviderApiKeyResult = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("saved"), info: ProviderAuthInfo }),
  Schema.Struct({ kind: Schema.Literal("rejected"), message: Schema.String }),
]);
export type SaveProviderApiKeyResult = typeof SaveProviderApiKeyResult.Type;
