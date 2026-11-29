import {
  SPEECH_STREAM_MAX_CHUNK_BYTES,
  type SpeechAcceleration,
  type SpeechSettings,
  type SpeechStreamText,
  type SpeechTranscriptionOptions,
} from "@scuttle/contracts";
import { effectiveSpeechLanguage } from "@scuttle/shared/speech";
import * as Effect from "effect/Effect";
import * as Scope from "effect/Scope";
import {
  makeSpeechTextCorrector,
  normalizeSpeechCustomWords,
  speechRecognitionWords,
} from "./customWords.ts";
import { removeSpeechFillerWords } from "./fillerWords.ts";
import type { SpeechModel } from "./model.ts";
import type { LoadedNativeSpeechModel } from "./native.ts";
import { nativeSpeechLanguage } from "./nativeLanguage.ts";
import {
  decodeSpeechPcm,
  MAX_SPEECH_BYTES,
  type SpeechError,
  SpeechInvalidAudioError,
  toSpeechError,
} from "./speechErrors.ts";

export interface SpeechStream {
  readonly feed: (
    pcm: Uint8Array,
  ) => Effect.Effect<
    { readonly revision: number; readonly text: SpeechStreamText | null },
    SpeechError
  >;
  readonly finish: Effect.Effect<string, SpeechError>;
}

export const finalizeSpeechTranscript = (
  text: string,
  removeFillers: boolean,
  language: string | undefined,
): string => (removeFillers ? removeSpeechFillerWords(text, language) : text).trim();

const cleanPreviewSegment = (
  value: string,
  correct: (text: string) => string,
  removeFillers: boolean,
  language: string | undefined,
): string => {
  const corrected = correct(value);
  if (!removeFillers || corrected.length === 0) return corrected;
  const hadLeadingSpace = /^\s/.test(corrected);
  const cleaned = removeSpeechFillerWords(corrected, language);
  return hadLeadingSpace && cleaned.length > 0 ? ` ${cleaned}` : cleaned;
};

export interface StreamSessionContext {
  readonly requireSupported: Effect.Effect<void, SpeechError>;
  readonly acquireSlot: (
    operation: string,
    released: ReturnType<typeof Promise.withResolvers<void>>,
  ) => Effect.Effect<void, SpeechError, Scope.Scope>;
  readonly readSettings: (operation: string) => Effect.Effect<SpeechSettings, SpeechError>;
  readonly selectedModel: (settings: SpeechSettings) => SpeechModel;
  readonly installedModelPath: (definition: SpeechModel) => Effect.Effect<string, SpeechError>;
  readonly silenceModelPath: (
    loaded: LoadedNativeSpeechModel,
    options: SpeechTranscriptionOptions,
    nativeStreaming: boolean,
  ) => Effect.Effect<string | undefined>;
  readonly loadModel: (
    modelPath: string,
    definition: SpeechModel,
    signal: AbortSignal,
    requestedAcceleration?: SpeechAcceleration,
  ) => Promise<LoadedNativeSpeechModel>;
  readonly canRetryOnCpu: (
    acceleration: SpeechAcceleration,
    loaded: LoadedNativeSpeechModel,
  ) => boolean;
  readonly markAutoCpu: (modelId: string) => void;
  readonly forgetModel: (target: LoadedNativeSpeechModel) => void;
  readonly waitForPendingLoad: () => Promise<void>;
  readonly lifetimeSignal: AbortSignal;
}

const attempt = <A>(operation: string, run: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => toSpeechError(operation, cause) });

export const openSpeechStreamSession = (
  ctx: StreamSessionContext,
  options: SpeechTranscriptionOptions,
): Effect.Effect<SpeechStream, SpeechError, Scope.Scope> =>
  Effect.gen(function* () {
    const operation = "streaming transcription";
    yield* ctx.requireSupported;
    const released = Promise.withResolvers<void>();
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, ctx.lifetimeSignal]);
    let finished = false;
    let closed = false;
    let started = false;
    let loaded: LoadedNativeSpeechModel | undefined;

    yield* ctx.acquireSlot(operation, released);
    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        closed = true;
        if (finished) return;
        const dispose = Effect.promise(async () => {
          controller.abort();
          await ctx.waitForPendingLoad().catch(() => undefined);
          if (loaded) {
            ctx.forgetModel(loaded);
            await loaded.dispose();
          }
        });
        if (loaded && started) {
          yield* attempt("reset stream", () => loaded!.reset()).pipe(
            Effect.timeout("2500 millis"),
            Effect.catch(() => dispose),
          );
        } else {
          yield* dispose;
        }
      }),
    );

    const settings = yield* ctx.readSettings(operation);
    const definition = ctx.selectedModel(settings);
    const language = effectiveSpeechLanguage(definition, options.speechLanguage);
    const dictionary = normalizeSpeechCustomWords(options.speechCustomWords);
    const customWords = dictionary.map(({ term }) => term);
    const recognitionWords = speechRecognitionWords(options.speechHints, customWords);
    let correct = makeSpeechTextCorrector(customWords, dictionary);
    const modelPath = yield* ctx.installedModelPath(definition);
    let streamModel = yield* attempt(operation, () =>
      ctx.loadModel(modelPath, definition, signal, settings.acceleration),
    );
    loaded = streamModel;
    const vadPath = yield* ctx.silenceModelPath(
      streamModel,
      options,
      streamModel.supportsStreaming,
    );
    let translateToEnglish = false;

    const beginStream = async () => {
      translateToEnglish =
        options.speechTranslateToEnglish &&
        !streamModel.supportsStreaming &&
        streamModel.supportsTranslation &&
        language !== "en";
      const vocabulary =
        streamModel.supportsVocabulary && !translateToEnglish && recognitionWords.length > 0
          ? recognitionWords
          : undefined;
      const hint = nativeSpeechLanguage(streamModel.languages, language);
      await streamModel.begin(
        {
          timestamps: "none",
          ...(hint ? { language: hint } : {}),
          ...(translateToEnglish ? { task: "translate", targetLanguage: "en" } : {}),
          ...(vocabulary ? { vocabulary } : {}),
        },
        options.speechSilenceFiltering,
        vadPath,
      );
      correct = makeSpeechTextCorrector(vocabulary ? [] : customWords, dictionary);
      started = true;
    };

    const received: Float32Array[] = [];
    let retriedOnCpu = false;
    const recoverOnCpu = async (cause: unknown) => {
      started = false;
      if (closed || signal.aborted || retriedOnCpu) throw cause;
      if (!ctx.canRetryOnCpu(settings.acceleration, streamModel)) throw cause;
      retriedOnCpu = true;
      ctx.forgetModel(streamModel);
      await streamModel.dispose();
      if (closed || signal.aborted) throw cause;
      streamModel = await ctx.loadModel(modelPath, definition, signal, "cpu");
      ctx.markAutoCpu(definition.id);
      loaded = streamModel;
      await beginStream();
      let update: Awaited<ReturnType<LoadedNativeSpeechModel["feed"]>> | undefined;
      for (const chunk of received) {
        if (closed || signal.aborted) throw new Error("Speech stream is closed.");
        update = await streamModel.feed(chunk);
      }
      return update;
    };

    yield* attempt(operation, async () => {
      try {
        await beginStream();
      } catch (cause) {
        await recoverOnCpu(cause);
      }
    });

    let byteLength = 0;
    let busy = false;
    let revisionBase = 0;
    let lastNativeRevision = 0;

    const run = <A>(work: () => Promise<A>) =>
      attempt(operation, async () => {
        if (busy || finished || closed || !started || signal.aborted) {
          throw new Error("Speech stream is not ready.");
        }
        busy = true;
        try {
          return await work();
        } finally {
          busy = false;
        }
      });

    const resolvedLang = () =>
      translateToEnglish ? "en" : language === "auto" ? undefined : language;

    return {
      feed: (bytes: Uint8Array) =>
        run(async () => {
          if (
            bytes.byteLength > SPEECH_STREAM_MAX_CHUNK_BYTES ||
            byteLength + bytes.byteLength > MAX_SPEECH_BYTES
          ) {
            throw new SpeechInvalidAudioError({
              byteLength: bytes.byteLength,
              message: "Speech stream audio limit exceeded.",
            });
          }
          const pcm = decodeSpeechPcm(bytes);
          byteLength += bytes.byteLength;
          received.push(pcm);
          let update: Awaited<ReturnType<LoadedNativeSpeechModel["feed"]>> | undefined;
          try {
            update = await streamModel.feed(pcm);
          } catch (cause) {
            update = await recoverOnCpu(cause);
            revisionBase += lastNativeRevision;
            lastNativeRevision = 0;
          }
          if (update) lastNativeRevision = update.revision;
          const lang = resolvedLang();
          return {
            revision: revisionBase + (update?.revision ?? lastNativeRevision),
            text: update?.text
              ? {
                  committed: cleanPreviewSegment(
                    update.text.committed,
                    correct,
                    options.speechRemoveFillerWords,
                    lang,
                  ),
                  tentative: cleanPreviewSegment(
                    update.text.tentative,
                    correct,
                    options.speechRemoveFillerWords,
                    lang,
                  ),
                }
              : null,
          };
        }),
      finish: run(async () => {
        let text: string;
        try {
          text = await streamModel.finish().catch(async (cause: unknown) => {
            await recoverOnCpu(cause);
            if (closed || signal.aborted) throw cause;
            return streamModel.finish();
          });
        } catch (cause) {
          started = false;
          throw cause;
        }
        finished = true;
        return finalizeSpeechTranscript(
          correct(text),
          options.speechRemoveFillerWords,
          resolvedLang(),
        );
      }),
    };
  });
