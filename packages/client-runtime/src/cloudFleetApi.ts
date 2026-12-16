import {
  CloudAgent,
  CloudAgentsSnapshot,
  CloudThread,
  CloudThreadDetailResponse,
  CloudThreadsSnapshot,
  type CloudThreadsQuery,
  cloudThreadsSearch,
  type SwapCloudEnvironmentRequest,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import {
  type ClientRequestOptions,
  lazyDecode,
  postJson,
  requestJsonSync,
  requestVoid,
} from "./httpHelpers.ts";

const agents = "/api/cloud/agents";
const threads = "/api/cloud/threads";
const decodeAgents = lazyDecode(CloudAgentsSnapshot);
const decodeThreads = lazyDecode(CloudThreadsSnapshot);
const decodeAgent = lazyDecode(CloudAgent);
const decodeThread = lazyDecode(CloudThread);
const decodeDetail = lazyDecode(CloudThreadDetailResponse);

export const createScuttleCloudFleetApi = (baseUrl?: string, options?: ClientRequestOptions) => {
  const json = <A>(path: string, decode: (input: unknown) => A, init?: RequestInit) =>
    Effect.runPromise(requestJsonSync(baseUrl, path, init, decode, options));

  return {
    listCloudAgents: () => json(agents, decodeAgents),
    syncCloudAgents: () => json(`${agents}/sync`, decodeAgents, postJson()),
    swapAgentEnvironment: (id: string, input: SwapCloudEnvironmentRequest) =>
      json(`${agents}/${encodeURIComponent(id)}/environment`, decodeAgent, postJson(input)),
    listCloudThreads: (query: CloudThreadsQuery = {}) =>
      json(threads + cloudThreadsSearch(query), decodeThreads),
    syncCloudThreads: () => json(`${threads}/sync`, decodeThreads, postJson()),
    getCloudThreadDetail: (id: string) =>
      json(`${threads}/${encodeURIComponent(id)}`, decodeDetail),
    swapThreadEnvironment: (id: string, input: SwapCloudEnvironmentRequest) =>
      json(`${threads}/${encodeURIComponent(id)}/environment`, decodeThread, postJson(input)),
    syncCloudFleet: () =>
      Effect.runPromise(requestVoid(baseUrl, "/api/cloud/fleet/sync", postJson(), options)),
  };
};

export type ScuttleCloudFleetApi = ReturnType<typeof createScuttleCloudFleetApi>;
