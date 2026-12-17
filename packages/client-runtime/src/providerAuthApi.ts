import {
  ProviderAuthInfo,
  ProviderLoginSession,
  SaveProviderApiKeyResult,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { lazyDecode, postJson, putJson, requestJsonSync } from "./httpHelpers.ts";

const decodeAuthInfo = lazyDecode(ProviderAuthInfo);
const decodeAuthInfoList = lazyDecode(Schema.Array(ProviderAuthInfo));
const decodeLoginSession = lazyDecode(ProviderLoginSession);
const decodeSaveResult = lazyDecode(SaveProviderApiKeyResult);

export interface ScuttleProviderAuthApi {
  readonly list: () => Promise<ReadonlyArray<ProviderAuthInfo>>;
  readonly get: (providerId: string) => Promise<ProviderAuthInfo>;
  readonly startLogin: (
    providerId: string,
    options?: { readonly remote?: boolean },
  ) => Promise<ProviderLoginSession>;
  readonly getLogin: (providerId: string, sessionId: string) => Promise<ProviderLoginSession>;
  readonly submitLoginCode: (
    providerId: string,
    sessionId: string,
    code: string,
  ) => Promise<ProviderLoginSession>;
  readonly cancelLogin: (providerId: string, sessionId: string) => Promise<ProviderLoginSession>;
  readonly saveApiKey: (providerId: string, apiKey: string) => Promise<SaveProviderApiKeyResult>;
  readonly removeApiKey: (providerId: string) => Promise<ProviderAuthInfo>;
  readonly signOut: (providerId: string) => Promise<ProviderAuthInfo>;
}

export const createScuttleProviderAuthApi = (baseUrl?: string): ScuttleProviderAuthApi => {
  const json = <A>(path: string, init: RequestInit | undefined, decode: (input: unknown) => A) =>
    Effect.runPromise(requestJsonSync(baseUrl, path, init, decode));
  const base = (providerId: string) => `/api/provider-auth/${encodeURIComponent(providerId)}`;
  const login = (providerId: string, sessionId: string) =>
    `${base(providerId)}/login/${encodeURIComponent(sessionId)}`;

  return {
    list: () => json("/api/provider-auth", undefined, decodeAuthInfoList),
    get: (providerId) => json(base(providerId), undefined, decodeAuthInfo),
    startLogin: (providerId, options) =>
      json(
        `${base(providerId)}/login`,
        postJson(options?.remote === true ? { remote: true } : undefined),
        decodeLoginSession,
      ),
    getLogin: (providerId, sessionId) =>
      json(login(providerId, sessionId), undefined, decodeLoginSession),
    submitLoginCode: (providerId, sessionId, code) =>
      json(`${login(providerId, sessionId)}/code`, postJson({ code }), decodeLoginSession),
    cancelLogin: (providerId, sessionId) =>
      json(login(providerId, sessionId), { method: "DELETE" }, decodeLoginSession),
    saveApiKey: (providerId, apiKey) =>
      json(`${base(providerId)}/api-key`, putJson({ apiKey }), decodeSaveResult),
    removeApiKey: (providerId) =>
      json(`${base(providerId)}/api-key`, { method: "DELETE" }, decodeAuthInfo),
    signOut: (providerId) => json(`${base(providerId)}/sign-out`, postJson(), decodeAuthInfo),
  };
};
