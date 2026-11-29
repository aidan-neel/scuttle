import type { Database } from "bun:sqlite";
import type {
  SpeechGpuDevice,
  SpeechModelInfo,
  SpeechModelsResponse,
  SpeechSettings,
  SpeechStatus,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { getSpeechModel, SPEECH_MODELS, type SpeechModel } from "./model.ts";
import {
  type SpeechError,
  SpeechModelNotFoundError,
  SpeechOperationError,
  toSpeechError,
} from "./speechErrors.ts";
import type * as SpeechModelStore from "./SpeechModelStore.ts";
import { updateSpeechSettings as writeSpeechSettings } from "./SpeechSettingsStore.ts";

export interface ActiveDownloadState {
  readonly modelId: string;
  readonly downloaded: number;
  readonly verifying: boolean;
}

export const buildSpeechStatus = Effect.fn("SpeechService.buildSpeechStatus")(function* (input: {
  readonly unsupportedReason: string | null;
  readonly settings: SpeechSettings;
  readonly selected: SpeechModel;
  readonly store: SpeechModelStore.SpeechModelStore["Service"];
  readonly discoverGpuDevices: Effect.Effect<ReadonlyArray<SpeechGpuDevice>, SpeechError>;
  readonly autoCpuModel: string | undefined;
  readonly loadedModelId: string | undefined;
  readonly loadedAcceleration: string | undefined;
  readonly loadedBackend: string | undefined;
  readonly activeTranscriptions: number;
}): Effect.fn.Return<SpeechStatus> {
  if (input.unsupportedReason) {
    return { supported: false, reason: input.unsupportedReason };
  }
  const ready = yield* input.store.isReady(input.selected);
  const gpuDevices = yield* input.discoverGpuDevices.pipe(Effect.orElseSucceed(() => []));
  const autoUsesCpu =
    gpuDevices.length === 0 ||
    input.autoCpuModel === input.selected.id ||
    (input.loadedModelId === input.selected.id &&
      input.loadedAcceleration === "auto" &&
      input.loadedBackend?.toLowerCase() === "cpu");
  return {
    supported: true,
    state: input.activeTranscriptions > 0 ? "transcribing" : ready ? "ready" : "missing-model",
    modelId: input.selected.id,
    model: input.selected.name,
    size: input.selected.size,
    supportsStreaming: input.selected.supportsStreaming,
    supportsBufferedStreaming: true,
    supportsModelLinking: true,
    supportsTranslation: input.selected.supportsTranslation,
    languages: input.selected.languages,
    supportsLanguageDetection: input.selected.supportsLanguageDetection,
    acceleration: input.settings.acceleration,
    benchmarkTier:
      input.settings.acceleration === "cpu" ||
      (input.settings.acceleration === "auto" && autoUsesCpu)
        ? "cpu"
        : "accelerated",
    modelUnloadTimeout: input.settings.modelUnloadTimeout,
    gpuDevices,
  };
});

export const buildSpeechModelsList = Effect.fn("SpeechService.buildSpeechModelsList")(
  function* (input: {
    readonly selected: SpeechModel;
    readonly store: SpeechModelStore.SpeechModelStore["Service"];
    readonly downloading: ActiveDownloadState | undefined;
    readonly includeBenchmarks: boolean;
  }): Effect.fn.Return<SpeechModelsResponse> {
    const models = yield* Effect.forEach(
      SPEECH_MODELS,
      (definition) =>
        Effect.all([input.store.isReady(definition), input.store.linkedFrom(definition)]).pipe(
          Effect.map(([ready, linkedFrom]): SpeechModelInfo => {
            const operation =
              input.downloading?.modelId === definition.id ? input.downloading : undefined;
            return {
              id: definition.id,
              name: definition.name,
              description: definition.description,
              size: definition.size,
              languages: definition.languages,
              ...(input.includeBenchmarks ? { benchmark: definition.benchmark } : {}),
              recommended: definition.recommended,
              supportsStreaming: definition.supportsStreaming,
              supportsLanguageDetection: definition.supportsLanguageDetection,
              supportsTranslation: definition.supportsTranslation,
              active: ready && input.selected.id === definition.id,
              state: operation
                ? operation.verifying
                  ? "verifying"
                  : "downloading"
                : ready
                  ? "installed"
                  : "downloadable",
              ...(operation ? { downloaded: operation.downloaded } : {}),
              ...(ready && linkedFrom ? { linkedFrom } : {}),
            };
          }),
        ),
      { concurrency: "unbounded" },
    );
    return { models };
  },
);

export const selectInstalledSpeechModel = (input: {
  readonly db: Database;
  readonly store: SpeechModelStore.SpeechModelStore["Service"];
  readonly modelId: string;
  readonly disposeModel: () => Promise<void>;
}) =>
  Effect.gen(function* () {
    const definition = getSpeechModel(input.modelId);
    if (!definition || !(yield* input.store.isReady(definition))) {
      return yield* new SpeechModelNotFoundError({ modelId: input.modelId });
    }
    yield* Effect.tryPromise({
      try: () => input.disposeModel(),
      catch: (cause) => toSpeechError("model selection", cause),
    });
    yield* Effect.try({
      try: () => writeSpeechSettings(input.db, { modelId: input.modelId }),
      catch: (cause) => new SpeechOperationError({ operation: "model selection", cause }),
    });
  });

export const removeInstalledSpeechModel = (input: {
  readonly db: Database;
  readonly store: SpeechModelStore.SpeechModelStore["Service"];
  readonly modelId: string;
  readonly selectedId: string;
  readonly onBeforeRemove: () => Promise<void>;
}) =>
  Effect.gen(function* () {
    const definition = getSpeechModel(input.modelId);
    if (!definition) return yield* new SpeechModelNotFoundError({ modelId: input.modelId });
    yield* Effect.tryPromise({
      try: () => input.onBeforeRemove(),
      catch: (cause) => toSpeechError("model removal", cause),
    });
    yield* input.store
      .remove(definition)
      .pipe(Effect.mapError((cause) => toSpeechError("model removal", cause)));
    if (input.selectedId !== input.modelId) return;
    const candidates = yield* Effect.forEach(
      SPEECH_MODELS.filter((candidate) => candidate.id !== input.modelId),
      (candidate) =>
        input.store.isReady(candidate).pipe(Effect.map((ready) => ({ candidate, ready }))),
      { concurrency: "unbounded" },
    );
    const replacement = candidates.find(({ ready }) => ready)?.candidate;
    if (replacement) {
      yield* Effect.try({
        try: () => writeSpeechSettings(input.db, { modelId: replacement.id }),
        catch: (cause) => new SpeechOperationError({ operation: "model removal", cause }),
      });
    }
  });
