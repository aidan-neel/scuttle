import {
  SpeechModelDownloadResponse,
  SpeechModelsResponse,
  SpeechProjectDictionary,
  type SpeechCustomWords,
  SpeechSettings,
  type SpeechSettingsPatch,
  SpeechStatus,
  type SpeechTranscriptionOptions,
  SpeechTranscriptionResult,
} from "@scuttle/contracts";
import { encodeSpeechPcmRequest } from "@scuttle/shared/speech";
import * as Effect from "effect/Effect";
import { lazyDecode, postJson, requestJsonSync, requestVoid } from "./httpHelpers.ts";

const decodeStatus = lazyDecode(SpeechStatus);
const decodeModels = lazyDecode(SpeechModelsResponse);
const decodeDownload = lazyDecode(SpeechModelDownloadResponse);
const decodeSettings = lazyDecode(SpeechSettings);
const decodeDictionary = lazyDecode(SpeechProjectDictionary);
const decodeTranscription = lazyDecode(SpeechTranscriptionResult);

export interface ScuttleSpeechApi {
  readonly getStatus: () => Promise<SpeechStatus>;
  readonly listModels: (options?: {
    readonly benchmarks?: boolean;
  }) => Promise<SpeechModelsResponse>;
  readonly downloadModel: (modelId: string) => Promise<SpeechModelDownloadResponse>;
  readonly cancelDownload: (modelId: string) => Promise<SpeechModelsResponse>;
  readonly selectModel: (modelId: string) => Promise<SpeechModelsResponse>;
  readonly removeModel: (modelId: string) => Promise<SpeechModelsResponse>;
  readonly linkModel: (path: string) => Promise<SpeechModelsResponse>;
  readonly prepare: () => Promise<void>;
  readonly getSettings: () => Promise<SpeechSettings>;
  readonly updateSettings: (patch: SpeechSettingsPatch) => Promise<SpeechSettings>;
  readonly getProjectDictionary: (projectId: string) => Promise<SpeechProjectDictionary>;
  readonly updateProjectDictionary: (
    projectId: string,
    words: SpeechCustomWords,
  ) => Promise<SpeechProjectDictionary>;
  readonly transcribe: (
    pcm: Float32Array,
    options: SpeechTranscriptionOptions,
  ) => Promise<SpeechTranscriptionResult>;
}

export const pcmBytes = (pcm: Float32Array): Uint8Array =>
  new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);

export const createScuttleSpeechApi = (baseUrl?: string): ScuttleSpeechApi => {
  const json = <A>(path: string, init: RequestInit | undefined, decode: (input: unknown) => A) =>
    Effect.runPromise(requestJsonSync(baseUrl, path, init, decode));
  const modelAction = (action: string, modelId: string) =>
    json(`/api/speech/models/${action}`, postJson({ modelId }), decodeModels);
  const dictionaryPath = (projectId: string) =>
    `/api/speech/projects/${encodeURIComponent(projectId)}/dictionary`;

  return {
    getStatus: () => json("/api/speech/status", undefined, decodeStatus),
    listModels: (options) =>
      json(
        `/api/speech/models${options?.benchmarks ? "?benchmarks=1" : ""}`,
        undefined,
        decodeModels,
      ),
    downloadModel: (modelId) =>
      json("/api/speech/models/download", postJson({ modelId }), decodeDownload),
    cancelDownload: (modelId) => modelAction("cancel", modelId),
    selectModel: (modelId) => modelAction("select", modelId),
    removeModel: (modelId) => modelAction("remove", modelId),
    linkModel: (path) => json("/api/speech/models/link", postJson({ path }), decodeModels),
    prepare: () => Effect.runPromise(requestVoid(baseUrl, "/api/speech/prepare", postJson())),
    getSettings: () => json("/api/speech/settings", undefined, decodeSettings),
    updateSettings: (patch) =>
      json("/api/speech/settings", { method: "PUT", body: JSON.stringify(patch) }, decodeSettings),
    getProjectDictionary: (projectId) =>
      json(dictionaryPath(projectId), undefined, decodeDictionary),
    updateProjectDictionary: (projectId, words) =>
      json(
        dictionaryPath(projectId),
        { method: "PUT", body: JSON.stringify({ words }) },
        decodeDictionary,
      ),
    transcribe: (pcm, options) =>
      json(
        "/api/speech/transcribe",
        {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: encodeSpeechPcmRequest(pcmBytes(pcm), { ...options }),
        },
        decodeTranscription,
      ),
  };
};
