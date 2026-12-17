import {
  ApplyUpdateResult,
  FleetUpdateOverview,
  ProviderUpdateStatus,
  UpdateOverview,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { lazyDecode, postJson, requestJsonSync } from "./httpHelpers.ts";

const decodeUpdateOverview = lazyDecode(UpdateOverview);
const decodeProviderUpdateStatus = lazyDecode(ProviderUpdateStatus);
const decodeApplyUpdateResult = lazyDecode(ApplyUpdateResult);
const decodeFleetUpdateOverview = lazyDecode(FleetUpdateOverview);

interface ScuttleUpdateApi {
  readonly getOverview: (options?: {
    readonly refresh?: boolean;
    readonly clientBuildId?: string;
  }) => Promise<UpdateOverview>;
  readonly checkAll: (options?: { readonly clientBuildId?: string }) => Promise<UpdateOverview>;
  readonly applyWebUpdate: () => Promise<ApplyUpdateResult>;
  readonly checkProvider: (providerId: string) => Promise<ProviderUpdateStatus>;
  readonly applyProviderUpdate: (providerId: string) => Promise<ApplyUpdateResult>;
  readonly getFleet: () => Promise<FleetUpdateOverview>;
  readonly updateEverywhere: () => Promise<FleetUpdateOverview>;
  readonly updateEnvironment: (environmentId: string) => Promise<FleetUpdateOverview>;
}

export const createScuttleUpdateApi = (baseUrl?: string): ScuttleUpdateApi => {
  const json = <A>(path: string, init: RequestInit | undefined, decode: (input: unknown) => A) =>
    Effect.runPromise(requestJsonSync(baseUrl, path, init, decode));

  const queryFor = (options?: { readonly refresh?: boolean; readonly clientBuildId?: string }) => {
    const qs = new URLSearchParams();
    if (options?.refresh) qs.set("refresh", "1");
    if (options?.clientBuildId) qs.set("clientBuildId", options.clientBuildId);
    return qs.size > 0 ? `?${qs.toString()}` : "";
  };

  return {
    getOverview: (options) =>
      json(`/api/updates${queryFor(options)}`, undefined, decodeUpdateOverview),
    checkAll: (options) =>
      json(
        "/api/updates/check",
        postJson(options?.clientBuildId ? { clientBuildId: options.clientBuildId } : {}),
        decodeUpdateOverview,
      ),
    applyWebUpdate: () => json("/api/updates/web/apply", postJson(), decodeApplyUpdateResult),
    checkProvider: (providerId) =>
      json(
        `/api/updates/providers/${encodeURIComponent(providerId)}/check`,
        postJson(),
        decodeProviderUpdateStatus,
      ),
    applyProviderUpdate: (providerId) =>
      json(
        `/api/updates/providers/${encodeURIComponent(providerId)}/apply`,
        postJson(),
        decodeApplyUpdateResult,
      ),
    getFleet: () => json("/api/updates/fleet", undefined, decodeFleetUpdateOverview),
    updateEverywhere: () => json("/api/updates/everywhere", postJson(), decodeFleetUpdateOverview),
    updateEnvironment: (environmentId) =>
      json(
        `/api/updates/environments/${encodeURIComponent(environmentId)}`,
        postJson(),
        decodeFleetUpdateOverview,
      ),
  };
};
