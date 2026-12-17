import {
  SelfDevApplyResult,
  type SelfDevAckInput,
  type SelfDevApplyInput,
  SelfDevStatus,
  type UpdateSelfDevSettingsInput,
} from "@scuttle/contracts";
import { ServerFetchError, resolveBaseHttpUrl } from "./connection.ts";
import { lazyDecode, patchJson, postJson } from "./httpHelpers.ts";

const decodeStatus = lazyDecode(SelfDevStatus);
const decodeApplyResult = lazyDecode(SelfDevApplyResult);

export interface ScuttleSelfDevApi {
  readonly getStatus: () => Promise<SelfDevStatus>;
  readonly updateSettings: (input: UpdateSelfDevSettingsInput) => Promise<SelfDevStatus>;
  readonly apply: (input?: SelfDevApplyInput) => Promise<SelfDevApplyResult>;
  readonly ack: (input: SelfDevAckInput) => Promise<SelfDevStatus>;
  readonly revert: () => Promise<SelfDevStatus>;
}

const extractErrorMessage = (payload: unknown, fallback: string): string => {
  if (typeof payload === "object" && payload !== null && "error" in payload) {
    const error = payload.error;
    if (typeof error === "string" && error.length > 0) return error;
  }
  return fallback;
};

export const createScuttleSelfDevApi = (
  baseUrl = "",
  fetchImpl?: typeof fetch,
): ScuttleSelfDevApi => {
  const requestFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> =
    fetchImpl ?? ((input, init) => globalThis.fetch(input, init));

  const json = async <A>(
    path: string,
    init: RequestInit | undefined,
    decode: (input: unknown) => A,
  ): Promise<A> => {
    const endpoint = `${resolveBaseHttpUrl(baseUrl)}${path}`;
    const headers = new Headers(init?.headers);
    if (init?.body !== undefined) headers.set("Content-Type", "application/json");

    let response: Response;
    try {
      response = await requestFetch(endpoint, { ...init, headers });
    } catch (cause) {
      throw new ServerFetchError({ endpoint, cause });
    }

    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      throw new ServerFetchError({
        endpoint,
        status: response.status,
        cause: new Error(extractErrorMessage(payload, `HTTP ${response.status}`)),
      });
    }

    try {
      return decode(payload);
    } catch (cause) {
      throw new ServerFetchError({ endpoint, cause });
    }
  };

  return {
    getStatus: () => json("/api/self-dev", undefined, decodeStatus),
    updateSettings: (input) => json("/api/self-dev/settings", patchJson(input), decodeStatus),
    apply: (input) => json("/api/self-dev/apply", postJson(input ?? {}), decodeApplyResult),
    ack: (input) => json("/api/self-dev/ack", postJson(input), decodeStatus),
    revert: () => json("/api/self-dev/revert", postJson(), decodeStatus),
  };
};
