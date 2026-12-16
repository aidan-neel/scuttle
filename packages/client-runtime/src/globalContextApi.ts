import { GlobalAgentContext, type UpdateGlobalAgentContextInput } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import type { ClientRequestOptions } from "./connection.ts";
import { lazyDecode, putJson, requestJsonSync } from "./httpHelpers.ts";

const decodeGlobalAgentContext = lazyDecode(GlobalAgentContext);

export interface ScuttleGlobalContextApi {
  readonly getGlobalAgentContext: () => Promise<GlobalAgentContext>;
  readonly updateGlobalAgentContext: (
    input: UpdateGlobalAgentContextInput,
  ) => Promise<GlobalAgentContext>;
}

export const createScuttleGlobalContextApi = (
  baseUrl?: string,
  options?: ClientRequestOptions,
): ScuttleGlobalContextApi => ({
  getGlobalAgentContext: () =>
    Effect.runPromise(
      requestJsonSync(
        baseUrl,
        "/api/global-agent-context",
        undefined,
        decodeGlobalAgentContext,
        options,
      ),
    ),
  updateGlobalAgentContext: (input) =>
    Effect.runPromise(
      requestJsonSync(
        baseUrl,
        "/api/global-agent-context",
        putJson(input),
        decodeGlobalAgentContext,
        options,
      ),
    ),
});
