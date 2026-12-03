import type {
  SpeechAcceleration,
  SpeechSettings,
  SpeechTranscriptionOptions,
} from "@scuttle/contracts";
import { effectiveSpeechLanguage } from "@scuttle/shared/speech";
import * as Effect from "effect/Effect";
import type { SpeechModel } from "./model.ts";
import type { LoadedNativeSpeechModel } from "./native.ts";
import { decodeSpeechPcm, type SpeechError, toSpeechError } from "./speechErrors.ts";
import {
  finalizeSpeechTranscript,
  modelVocabulary,
  nativeSpeechOptions,
  type SpeechVocabulary,
  speechTextCorrector,
  speechVocabulary,
  transcriptLanguage,
} from "./speechTranscription.ts";

interface BatchTranscriptionDeps {
  readonly settings: SpeechSettings;
  readonly definition: SpeechModel;
  readonly modelPath: string;
  readonly lifetimeSignal: AbortSignal;
  readonly loadModel: (
    modelPath: string,
    definition: SpeechModel,
    signal: AbortSignal,
    requestedAcceleration?: SpeechAcceleration,
  ) => Promise<LoadedNativeSpeechModel>;
  readonly silenceModelPath: (
    loaded: LoadedNativeSpeechModel,
    options: SpeechTranscriptionOptions,
    nativeStreaming: boolean,
  ) => Effect.Effect<string | undefined>;
  readonly canRetryOnCpu: (
    acceleration: SpeechAcceleration,
    loaded: LoadedNativeSpeechModel,
  ) => boolean;
  readonly dropModel: (target: LoadedNativeSpeechModel) => void;
  readonly markAutoCpu: (modelId: string) => void;
  readonly onActiveChange: (delta: number) => void;
}

interface TranscriptionRequest {
  readonly pcm: Float32Array;
  readonly language: string;
  readonly translateToEnglish: boolean;
  readonly vocabulary: SpeechVocabulary;
  readonly filterSilence: boolean;
  readonly vadPath: string | undefined;
}

interface Transcript {
  readonly model: LoadedNativeSpeechModel;
  readonly text: string;
}

const loadSpeechModel = (deps: BatchTranscriptionDeps, acceleration: SpeechAcceleration) =>
  Effect.tryPromise({
    try: (signal) =>
      deps.loadModel(
        deps.modelPath,
        deps.definition,
        AbortSignal.any([signal, deps.lifetimeSignal]),
        acceleration,
      ),
    catch: (cause) => toSpeechError("model preparation", cause),
  });

/** An interrupted or failed run can leave the worker mid-request, so the model is dropped. */
const transcribeOnModel = (
  deps: BatchTranscriptionDeps,
  model: LoadedNativeSpeechModel,
  request: TranscriptionRequest,
): Effect.Effect<Transcript, SpeechError> =>
  Effect.tryPromise({
    try: (signal) => {
      signal.addEventListener("abort", () => deps.dropModel(model), { once: true });

      const options = nativeSpeechOptions(
        model,
        request.language,
        request.translateToEnglish,
        modelVocabulary(model, request.vocabulary, request.translateToEnglish),
      );
      return model.transcribe(request.pcm, options, request.filterSilence, request.vadPath);
    },
    catch: (cause) => {
      deps.dropModel(model);
      return toSpeechError("inference", cause);
    },
  }).pipe(Effect.map(({ text }) => ({ model, text })));

const transcribeWithCpuFallback = (
  deps: BatchTranscriptionDeps,
  loaded: LoadedNativeSpeechModel,
  request: TranscriptionRequest,
) =>
  transcribeOnModel(deps, loaded, request).pipe(
    Effect.catch((error) => {
      if (!deps.canRetryOnCpu(deps.settings.acceleration, loaded)) return Effect.fail(error);

      return loadSpeechModel(deps, "cpu").pipe(
        Effect.flatMap((cpu) => {
          deps.markAutoCpu(deps.definition.id);
          return transcribeOnModel(deps, cpu, request);
        }),
      );
    }),
  );

const transcribePcm = Effect.fn("SpeechService.transcribePcm")(function* (
  deps: BatchTranscriptionDeps,
  pcm: Float32Array,
  options: SpeechTranscriptionOptions,
) {
  const language = effectiveSpeechLanguage(deps.definition, options.speechLanguage);
  const translateToEnglish =
    options.speechTranslateToEnglish && deps.definition.supportsTranslation && language !== "en";

  const loaded = yield* loadSpeechModel(deps, deps.settings.acceleration);
  const vadPath = yield* deps.silenceModelPath(loaded, options, false);
  const vocabulary = speechVocabulary(options);

  const { model, text } = yield* transcribeWithCpuFallback(deps, loaded, {
    pcm,
    language,
    translateToEnglish,
    vocabulary,
    filterSilence: options.speechSilenceFiltering,
    vadPath,
  });

  const correct = speechTextCorrector(
    vocabulary,
    modelVocabulary(model, vocabulary, translateToEnglish),
  );
  return finalizeSpeechTranscript(
    correct(text),
    options.speechRemoveFillerWords,
    transcriptLanguage(language, translateToEnglish),
  );
});

export const runBatchTranscription = Effect.fn("SpeechService.runBatchTranscription")(function* (
  deps: BatchTranscriptionDeps,
  pcmBytes: Uint8Array,
  options: SpeechTranscriptionOptions,
) {
  const pcm = yield* Effect.try({
    try: () => decodeSpeechPcm(pcmBytes),
    catch: (cause) => toSpeechError("transcription", cause),
  });

  deps.onActiveChange(1);
  return yield* transcribePcm(deps, pcm, options).pipe(
    Effect.ensuring(Effect.sync(() => deps.onActiveChange(-1))),
  );
});
