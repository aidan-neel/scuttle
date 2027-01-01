import {
  type AddExternalSkillInput,
  type CheckExternalSkillInput,
  ExternalSkill,
  ExternalSkillList,
  ModelInstructions,
  ModelInstructionsList,
  type ModelInstructionsProvider,
  type UpdateExternalSkillInput,
  type UpdateModelInstructionsInput,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { lazyDecode, patchJson, postJson, putJson, requestJsonSync } from "./httpHelpers.ts";

const decodeModelInstructions = lazyDecode(ModelInstructions);
const decodeModelInstructionsList = lazyDecode(ModelInstructionsList);
const decodeExternalSkill = lazyDecode(ExternalSkill);
const decodeExternalSkillList = lazyDecode(ExternalSkillList);

export interface ScuttleAgentStackApi {
  readonly listModelInstructions: () => Promise<ModelInstructionsList>;
  readonly updateModelInstructions: (
    provider: ModelInstructionsProvider,
    input: UpdateModelInstructionsInput,
  ) => Promise<ModelInstructions>;
  readonly resetModelInstructions: (
    provider: ModelInstructionsProvider,
  ) => Promise<ModelInstructions>;
  readonly listExternalSkills: () => Promise<ExternalSkillList>;
  readonly addExternalSkill: (input: AddExternalSkillInput) => Promise<ExternalSkill>;
  readonly updateExternalSkill: (
    id: string,
    input: UpdateExternalSkillInput,
  ) => Promise<ExternalSkill>;
  readonly checkExternalSkill: (
    id: string,
    input?: CheckExternalSkillInput,
  ) => Promise<ExternalSkill>;
  /** Without `force`, the server refuses to delete a checkout that has local edits. */
  readonly removeExternalSkill: (
    id: string,
    options?: { readonly force: boolean },
  ) => Promise<ExternalSkillList>;
}

const instructionsPath = (provider: ModelInstructionsProvider): string =>
  `/api/model-instructions/${provider}`;

const externalSkillPath = (id: string): string => `/api/external-skills/${encodeURIComponent(id)}`;

export const createScuttleAgentStackApi = (baseUrl?: string): ScuttleAgentStackApi => {
  const send = <A>(path: string, init: RequestInit | undefined, decode: (input: unknown) => A) =>
    Effect.runPromise(requestJsonSync(baseUrl, path, init, decode));

  return {
    listModelInstructions: () =>
      send("/api/model-instructions", undefined, decodeModelInstructionsList),
    updateModelInstructions: (provider, input) =>
      send(instructionsPath(provider), putJson(input), decodeModelInstructions),
    resetModelInstructions: (provider) =>
      send(`${instructionsPath(provider)}/reset`, postJson(), decodeModelInstructions),
    listExternalSkills: () => send("/api/external-skills", undefined, decodeExternalSkillList),
    addExternalSkill: (input) => send("/api/external-skills", postJson(input), decodeExternalSkill),
    updateExternalSkill: (id, input) =>
      send(externalSkillPath(id), patchJson(input), decodeExternalSkill),
    checkExternalSkill: (id, input) =>
      send(`${externalSkillPath(id)}/update`, postJson(input ?? {}), decodeExternalSkill),
    removeExternalSkill: (id, options) =>
      send(
        `${externalSkillPath(id)}${options?.force === true ? "?force=true" : ""}`,
        { method: "DELETE" },
        decodeExternalSkillList,
      ),
  };
};
