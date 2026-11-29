import type {
  SpeechAcceleration,
  SpeechSettings,
  SpeechTranscriptionOptions,
} from "@scuttle/contracts";
import { effectiveSpeechLanguage } from "@scuttle/shared/speech";
import * as Effect from "effect/Effect";
import {
  makeSpeechTextCorrector,
  normalizeSpeechCustomWords,
  speechRecognitionWords,
} from "./customWords.ts";
import type { SpeechModel } from "./model.ts";
import type { LoadedNativeSpeechModel } from "./native.ts";
import { nativeSpeechLanguage } from "./nativeLanguage.ts";
import { decodeSpeechPcm, type SpeechError, toSpeechError } from "./speechErrors.ts";
import { finalizeSpeechTranscript } from "./speechStreamSession.ts";

export interface BatchTranscribeContext {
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

export const runBatchTranscription = (
  ctx: BatchTranscribeContext,
  pcmBytes: Uint8Array,
  txOptions: SpeechTranscriptionOptions,
): Effect.Effect<string, SpeechError> =>
  Effect.gen(function* () {
    const pcm = yield* Effect.try({
      try: () => decodeSpeechPcm(pcmBytes),
      catch: (cause) => toSpeechError("transcription", cause),
    });
    if (pcm.length === 0) return "";
    ctx.onActiveChange(1);
    return yield* Effect.gen(function* () {
      const language = effectiveSpeechLanguage(ctx.definition, txOptions.speechLanguage);
      const translateToEnglish =
        txOptions.speechTranslateToEnglish &&
        ctx.definition.supportsTranslation &&
        language !== "en";
      const loaded = yield* Effect.tryPromise({
        try: (signal) =>
          ctx.loadModel(
            ctx.modelPath,
            ctx.definition,
            AbortSignal.any([signal, ctx.lifetimeSignal]),
            ctx.settings.acceleration,
          ),
        catch: (cause) => toSpeechError("model preparation", cause),
      });
      const vadPath = yield* ctx.silenceModelPath(loaded, txOptions, false);
      const dictionary = normalizeSpeechCustomWords(txOptions.speechCustomWords);
      const customWords = dictionary.map(({ term }) => term);
      const recognitionWords = speechRecognitionWords(txOptions.speechHints, customWords);
      const vocabularyFor = (inference: LoadedNativeSpeechModel) =>
        inference.supportsVocabulary && !translateToEnglish ? recognitionWords : [];

      const transcribeWith = (inference: LoadedNativeSpeechModel) =>
        Effect.tryPromise({
          try: (signal) => {
            signal.addEventListener("abort", () => ctx.dropModel(inference), { once: true });
            const hint = nativeSpeechLanguage(inference.languages, language);
            return inference.transcribe(
              pcm,
              {
                timestamps: "none",
                ...(hint ? { language: hint } : {}),
                ...(translateToEnglish
                  ? { task: "translate" as const, targetLanguage: "en" as const }
                  : {}),
                ...(vocabularyFor(inference).length > 0 ? { vocabulary: recognitionWords } : {}),
              },
              txOptions.speechSilenceFiltering,
              vadPath,
            );
          },
          catch: (cause) => {
            ctx.dropModel(inference);
            return toSpeechError("inference", cause);
          },
        });

      let inference = loaded;
      const result = yield* transcribeWith(loaded).pipe(
        Effect.catch((error) => {
          if (!ctx.canRetryOnCpu(ctx.settings.acceleration, loaded)) return Effect.fail(error);
          return Effect.tryPromise({
            try: (signal) =>
              ctx.loadModel(
                ctx.modelPath,
                ctx.definition,
                AbortSignal.any([signal, ctx.lifetimeSignal]),
                "cpu",
              ),
            catch: (cause) => toSpeechError("model preparation", cause),
          }).pipe(
            Effect.flatMap((cpu) => {
              ctx.markAutoCpu(ctx.definition.id);
              inference = cpu;
              return transcribeWith(cpu);
            }),
          );
        }),
      );

      const correct = makeSpeechTextCorrector(
        vocabularyFor(inference).length > 0 ? [] : customWords,
        dictionary,
      );
      return finalizeSpeechTranscript(
        correct(result.text),
        txOptions.speechRemoveFillerWords,
        translateToEnglish ? "en" : language === "auto" ? undefined : language,
      );
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          ctx.onActiveChange(-1);
        }),
      ),
    );
  });
