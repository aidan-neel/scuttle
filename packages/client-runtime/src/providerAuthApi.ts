import { ProviderAuthInfo, ProviderLoginSession } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { lazyDecode, postJson, putJson, requestJsonSync } from "./httpHelpers.ts";

const decodeAuthInfo = lazyDecode(ProviderAuthInfo);
const decodeAuthInfoList = lazyDecode(Schema.Array(ProviderAuthInfo));
const decodeLoginSession = lazyDecode(ProviderLoginSession);

export interface ScuttleProviderAuthApi {
  readonly list: () => Promise<ReadonlyArray<ProviderAuthInfo>>;
  readonly get: (providerId: string) => Promise<ProviderAuthInfo>;
  readonly startLogin: (providerId: string) => Promise<ProviderLoginSession>;
  readonly getLogin: (providerId: string) => Promise<ProviderLoginSession>;
  readonly submitLoginCode: (providerId: string, code: string) => Promise<ProviderLoginSession>;
  readonly cancelLogin: (providerId: string) => Promise<ProviderLoginSession>;
  readonly saveApiKey: (providerId: string, apiKey: string) => Promise<ProviderAuthInfo>;
  readonly removeApiKey: (providerId: string) => Promise<ProviderAuthInfo>;
  readonly signOut: (providerId: string) => Promise<ProviderAuthInfo>;
}

export const createScuttleProviderAuthApi = (baseUrl?: string): ScuttleProviderAuthApi => {
  const json = <A>(path: string, init: RequestInit | undefined, decode: (input: unknown) => A) =>
    Effect.runPromise(requestJsonSync(baseUrl, path, init, decode));
  const base = (providerId: string) => `/api/provider-auth/${encodeURIComponent(providerId)}`;

  return {
    list: () => json("/api/provider-auth", undefined, decodeAuthInfoList),
    get: (providerId) => json(base(providerId), undefined, decodeAuthInfo),
    startLogin: (providerId) => json(`${base(providerId)}/login`, postJson(), decodeLoginSession),
    getLogin: (providerId) => json(`${base(providerId)}/login`, undefined, decodeLoginSession),
    submitLoginCode: (providerId, code) =>
      json(`${base(providerId)}/login/code`, postJson({ code }), decodeLoginSession),
    cancelLogin: (providerId) =>
      json(`${base(providerId)}/login`, { method: "DELETE" }, decodeLoginSession),
    saveApiKey: (providerId, apiKey) =>
      json(`${base(providerId)}/api-key`, putJson({ apiKey }), decodeAuthInfo),
    removeApiKey: (providerId) =>
      json(`${base(providerId)}/api-key`, { method: "DELETE" }, decodeAuthInfo),
    signOut: (providerId) => json(`${base(providerId)}/sign-out`, postJson(), decodeAuthInfo),
  };
};
