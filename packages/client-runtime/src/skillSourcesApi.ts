import { SkillSourcesState, type UpdateSkillSourcesInput } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { lazyDecode, postJson, putJson, requestJsonSync } from "./httpHelpers.ts";

const decodeSkillSources = lazyDecode(SkillSourcesState);

export interface ScuttleSkillSourcesApi {
  readonly getSources: () => Promise<SkillSourcesState>;
  readonly updateSources: (input: UpdateSkillSourcesInput) => Promise<SkillSourcesState>;
  readonly rescan: () => Promise<SkillSourcesState>;
}

export const createScuttleSkillSourcesApi = (baseUrl?: string): ScuttleSkillSourcesApi => {
  const json = (path: string, init?: RequestInit) =>
    Effect.runPromise(requestJsonSync(baseUrl, path, init, decodeSkillSources));

  return {
    getSources: () => json("/api/skill-sources"),
    updateSources: (input) => json("/api/skill-sources", putJson(input)),
    rescan: () => json("/api/skill-sources/rescan", postJson()),
  };
};
