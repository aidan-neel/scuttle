import { UsageLimitsReport } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { lazyDecode, requestJsonSync } from "./httpHelpers.ts";

const decodeUsageLimitsReport = lazyDecode(UsageLimitsReport);

interface ScuttleUsageLimitsApi {
  readonly getLimits: (options?: { readonly refresh?: boolean }) => Promise<UsageLimitsReport>;
}

export const createScuttleUsageLimitsApi = (baseUrl?: string): ScuttleUsageLimitsApi => ({
  getLimits: (options) =>
    Effect.runPromise(
      requestJsonSync(
        baseUrl,
        options?.refresh ? "/api/usage/limits?refresh=1" : "/api/usage/limits",
        undefined,
        decodeUsageLimitsReport,
      ),
    ),
});
