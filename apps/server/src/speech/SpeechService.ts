import type {
  SpeechAcceleration,
  SpeechCustomWords,
  SpeechGpuDevice,
  SpeechModelDownloadResponse,
  SpeechModelsResponse,
  SpeechProjectDictionary,
  SpeechSettings,
  SpeechSettingsPatch,
  SpeechStatus,
  SpeechTranscriptionOptions,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Sqlite from "../persistence/Sqlite.ts";
import {
  DEFAULT_SPEECH_MODEL_ID,
  getSpeechModel,
  isSpeechPlatformSupported,
  SPEECH_MODELS,
  type SpeechModel,
} from "./model.ts";
import {
  listNativeSpeechGpuDevices,
  loadNativeSpeechModel,
  type LoadedNativeSpeechModel,
} from "./native.ts";
import { runBatchTranscription } from "./speechBatchTranscribe.ts";
import {
  buildSpeechModelsList,
  buildSpeechStatus,
  removeInstalledSpeechModel,
  selectInstalledSpeechModel,
} from "./speechCatalogOps.ts";
import {
  type SpeechError,
  SpeechModelNotFoundError,
  SpeechOperationError,
  SpeechUnsupportedPlatformError,
  toSpeechError,
} from "./speechErrors.ts";
import { createSpeechRuntime } from "./speechModelRuntime.ts";
import * as SpeechModelStore from "./SpeechModelStore.ts";
import {
  getProjectDictionary as readProjectDictionary,
  getSpeechSettings as readSpeechSettings,
  updateProjectDictionary as writeProjectDictionary,
  updateSpeechSettings as writeSpeechSettings,
} from "./SpeechSettingsStore.ts";
import { openSpeechStreamSession, type SpeechStream } from "./speechStreamSession.ts";

export {
  decodeSpeechPcm,
  MAX_SPEECH_BYTES,
  SpeechBusyError,
  SpeechDownloadCancelledError,
  type SpeechError,
  SpeechInvalidAudioError,
  SpeechModelNotFoundError,
  SpeechOperationError,
  SpeechUnsupportedPlatformError,
} from "./speechErrors.ts";
export type { SpeechStream } from "./speechStreamSession.ts";

export interface SpeechServiceOptions {
  readonly platform?: NodeJS.Platform;
  readonly architecture?: string;
  readonly libc?: "gnu" | "musl";
  readonly listGpuDevices?: () => Promise<ReadonlyArray<SpeechGpuDevice>>;
  readonly loadNativeModel?: typeof loadNativeSpeechModel;
  readonly moduleUrl?: string;
}

export class SpeechService extends Context.Service<
  SpeechService,
  {
    readonly status: Effect.Effect<SpeechStatus, SpeechError>;
    readonly models: (
      includeBenchmarks: boolean,
    ) => Effect.Effect<SpeechModelsResponse, SpeechError>;
    readonly downloadModel: (
      modelId: string,
    ) => Effect.Effect<SpeechModelDownloadResponse, SpeechError>;
    readonly cancelDownload: (modelId: string) => Effect.Effect<SpeechModelsResponse, SpeechError>;
    readonly selectModel: (modelId: string) => Effect.Effect<SpeechModelsResponse, SpeechError>;
    readonly removeModel: (modelId: string) => Effect.Effect<SpeechModelsResponse, SpeechError>;
    readonly linkModels: (source: string) => Effect.Effect<SpeechModelsResponse, SpeechError>;
    readonly prepareModel: Effect.Effect<void, SpeechError>;
    readonly getSettings: Effect.Effect<SpeechSettings, SpeechError>;
    readonly updateSettings: (
      patch: SpeechSettingsPatch,
    ) => Effect.Effect<SpeechSettings, SpeechError>;
    readonly getProjectDictionary: (
      projectId: string,
    ) => Effect.Effect<SpeechProjectDictionary, SpeechError>;
    readonly updateProjectDictionary: (
      projectId: string,
      words: SpeechCustomWords,
    ) => Effect.Effect<SpeechProjectDictionary, SpeechError>;
    readonly transcribe: (
      pcmBytes: Uint8Array,
      options: SpeechTranscriptionOptions,
    ) => Effect.Effect<string, SpeechError>;
    readonly startStream: (
      options: SpeechTranscriptionOptions,
    ) => Effect.Effect<SpeechStream, SpeechError, Scope.Scope>;
  }
>()("scuttle/server/SpeechService") {}

const detectLinuxLibc = (): "gnu" | "musl" | undefined => {
  if (process.platform !== "linux") return undefined;
  const report = process.report?.getReport?.() as
    | { readonly header?: { readonly glibcVersionRuntime?: string } }
    | undefined;
  return report?.header?.glibcVersionRuntime ? "gnu" : "musl";
};

const make = (options: SpeechServiceOptions = {}) =>
  Effect.gen(function* () {
    const { db } = yield* Sqlite.SqliteDatabase;
    const store = yield* SpeechModelStore.SpeechModelStore;

    const platform = options.platform ?? process.platform;
    const architecture = options.architecture ?? process.arch;
    const libc = options.libc ?? detectLinuxLibc();
    const unsupportedReason = isSpeechPlatformSupported(platform, architecture, libc)
      ? null
      : `voice transcription is not available on ${platform}-${architecture}`;

    const listGpuDevices =
      options.listGpuDevices ?? (() => listNativeSpeechGpuDevices(options.moduleUrl));
    const runtime = yield* createSpeechRuntime({
      store,
      loadNativeModel: options.loadNativeModel ?? loadNativeSpeechModel,
      moduleUrl: options.moduleUrl,
    });

    const discoverGpuDevices = yield* Effect.tryPromise({
      try: () => listGpuDevices(),
      catch: (cause) => new SpeechOperationError({ operation: "discover GPU devices", cause }),
    }).pipe(
      Effect.cachedWithTTL((exit) => (Exit.isSuccess(exit) ? Duration.infinity : "1 minute")),
    );

    const canRetryOnCpu = (acceleration: SpeechAcceleration, loaded: LoadedNativeSpeechModel) =>
      acceleration === "auto" && loaded.backend.toLowerCase() !== "cpu";

    const selectedModel = (settings: SpeechSettings): SpeechModel =>
      getSpeechModel(settings.modelId) ?? getSpeechModel(DEFAULT_SPEECH_MODEL_ID)!;

    const installedModelPath = (definition: SpeechModel) =>
      store.installedPath(definition).pipe(
        Effect.filterOrFail(
          (modelPath): modelPath is string => modelPath !== undefined,
          () => new SpeechModelNotFoundError({ modelId: definition.id }),
        ),
      );

    const readSettings = (operation: string) =>
      Effect.try({
        try: () => readSpeechSettings(db),
        catch: (cause) => new SpeechOperationError({ operation, cause }),
      }).pipe(
        Effect.tap((settings) =>
          Effect.sync(() =>
            runtime.syncSettings(
              settings.modelId,
              settings.acceleration,
              settings.modelUnloadTimeout,
            ),
          ),
        ),
      );

    const readModels = (includeBenchmarks: boolean) =>
      readSettings("model listing").pipe(
        Effect.flatMap((settings) =>
          buildSpeechModelsList({
            selected: selectedModel(settings),
            store,
            downloading: runtime.downloading,
            includeBenchmarks,
          }),
        ),
      );
    const modelsEffect = readModels(false);

    const requireSupported = Effect.suspend(() =>
      unsupportedReason
        ? Effect.fail(new SpeechUnsupportedPlatformError({ platform, architecture }))
        : Effect.void,
    );

    const silenceModelPath = Effect.fn("SpeechService.silenceModelPath")(function* (
      loaded: LoadedNativeSpeechModel,
      txOptions: SpeechTranscriptionOptions,
      nativeStreaming: boolean,
    ) {
      if (!txOptions.speechSilenceFiltering && (nativeStreaming || loaded.supportsLongForm)) {
        return undefined;
      }
      return yield* runtime.acquireSilenceModel("recording");
    });

    const streamCtx = {
      requireSupported,
      acquireSlot: runtime.acquireSlot,
      readSettings,
      selectedModel,
      installedModelPath,
      silenceModelPath,
      loadModel: runtime.loadModel,
      canRetryOnCpu,
      markAutoCpu: runtime.markAutoCpu,
      forgetModel: runtime.forgetModel,
      waitForPendingLoad: runtime.waitForPendingLoad,
      lifetimeSignal: runtime.lifetimeSignal,
    };

    return SpeechService.of({
      status: readSettings("status").pipe(
        Effect.flatMap((settings) =>
          buildSpeechStatus({
            unsupportedReason,
            settings,
            selected: selectedModel(settings),
            store,
            discoverGpuDevices,
            autoCpuModel: runtime.autoCpuModel,
            loadedModelId: runtime.loadedModelId,
            loadedAcceleration: runtime.loadedAcceleration,
            loadedBackend: runtime.loadedBackend,
            activeTranscriptions: runtime.activeTranscriptions,
          }),
        ),
      ),
      models: readModels,
      prepareModel: readSettings("model preparation").pipe(
        Effect.flatMap((settings) =>
          runtime.exclusive(
            "model preparation",
            requireSupported.pipe(
              Effect.andThen(installedModelPath(selectedModel(settings))),
              Effect.flatMap((modelPath) =>
                Effect.tryPromise({
                  try: (signal) =>
                    runtime.loadModel(
                      modelPath,
                      selectedModel(settings),
                      AbortSignal.any([signal, runtime.lifetimeSignal]),
                      settings.acceleration,
                    ),
                  catch: (cause) => toSpeechError("model preparation", cause),
                }).pipe(
                  Effect.timeout("2 minutes"),
                  Effect.catchTags({
                    TimeoutError: (cause) =>
                      Effect.fail(
                        new SpeechOperationError({ operation: "model preparation", cause }),
                      ),
                  }),
                ),
              ),
            ),
          ),
        ),
      ),
      transcribe: Effect.fn("SpeechService.transcribe")(function* (pcmBytes, txOptions) {
        const settings = yield* readSettings("transcription");
        return yield* runtime.exclusive(
          "transcription",
          Effect.gen(function* () {
            yield* requireSupported;
            const definition = selectedModel(settings);
            const modelPath = yield* installedModelPath(definition);
            return yield* runBatchTranscription(
              {
                settings,
                definition,
                modelPath,
                lifetimeSignal: runtime.lifetimeSignal,
                loadModel: runtime.loadModel,
                silenceModelPath,
                canRetryOnCpu,
                dropModel: runtime.dropModel,
                markAutoCpu: runtime.markAutoCpu,
                onActiveChange: runtime.adjustActiveTranscriptions,
              },
              pcmBytes,
              txOptions,
            );
          }),
        );
      }),
      startStream: Effect.fn("SpeechService.startStream")(function* (txOptions) {
        const session = yield* Scope.fork(yield* Effect.scope);
        return yield* openSpeechStreamSession(streamCtx, txOptions).pipe(
          Scope.provide(session),
          Effect.onError((cause) => Scope.close(session, Exit.failCause(cause))),
        );
      }),
      downloadModel: Effect.fn("SpeechService.downloadModel")(function* (modelId) {
        yield* requireSupported;
        const cancelled = yield* runtime
          .download(modelId)
          .pipe(
            Effect.as(false),
            Effect.catchTags({ SpeechDownloadCancelledError: () => Effect.succeed(true) }),
          );
        return { ...(yield* modelsEffect), cancelled };
      }),
      cancelDownload: Effect.fn("SpeechService.cancelDownload")((modelId) =>
        runtime.cancelDownload(modelId).pipe(Effect.andThen(modelsEffect)),
      ),
      selectModel: Effect.fn("SpeechService.selectModel")((modelId) =>
        runtime
          .exclusive(
            "model selection",
            selectInstalledSpeechModel({
              db,
              store,
              modelId,
              disposeModel: runtime.disposeModel,
            }),
          )
          .pipe(Effect.andThen(modelsEffect)),
      ),
      removeModel: Effect.fn("SpeechService.removeModel")((modelId) =>
        runtime
          .exclusive(
            "model removal",
            readSettings("model removal").pipe(
              Effect.flatMap((settings) =>
                removeInstalledSpeechModel({
                  db,
                  store,
                  modelId,
                  selectedId: selectedModel(settings).id,
                  onBeforeRemove: async () => {
                    await runtime.waitForPendingLoad().catch(() => undefined);
                    if (runtime.loadedModelId === modelId) await runtime.disposeModel();
                  },
                }),
              ),
            ),
          )
          .pipe(Effect.andThen(modelsEffect)),
      ),
      linkModels: Effect.fn("SpeechService.linkModels")(function* (source) {
        yield* requireSupported;
        const settings = yield* readSettings("model linking");
        const linked = yield* runtime.exclusive(
          "model linking",
          store
            .link(SPEECH_MODELS, source)
            .pipe(Effect.mapError((cause) => toSpeechError("model linking", cause))),
        );
        const first = linked[0];
        if (first === undefined) return yield* new SpeechModelNotFoundError({ modelId: source });
        if (!(yield* store.isReady(selectedModel(settings)))) {
          yield* Effect.try({
            try: () => writeSpeechSettings(db, { modelId: first }),
            catch: (cause) => new SpeechOperationError({ operation: "model linking", cause }),
          });
        }
        return yield* modelsEffect;
      }),
      getSettings: readSettings("get settings"),
      updateSettings: Effect.fn("SpeechService.updateSettings")(function* (patch) {
        if (patch.modelId !== undefined && !getSpeechModel(patch.modelId)) {
          return yield* new SpeechModelNotFoundError({ modelId: patch.modelId });
        }
        const next = yield* Effect.try({
          try: () => writeSpeechSettings(db, patch),
          catch: (cause) => new SpeechOperationError({ operation: "update settings", cause }),
        });
        runtime.syncSettings(next.modelId, next.acceleration, next.modelUnloadTimeout);
        return next;
      }),
      getProjectDictionary: Effect.fn("SpeechService.getProjectDictionary")((projectId) =>
        Effect.try({
          try: () => readProjectDictionary(db, projectId),
          catch: (cause) =>
            new SpeechOperationError({ operation: "get project dictionary", cause }),
        }),
      ),
      updateProjectDictionary: Effect.fn("SpeechService.updateProjectDictionary")(
        (projectId, words) =>
          Effect.try({
            try: () => writeProjectDictionary(db, projectId, words),
            catch: (cause) =>
              new SpeechOperationError({ operation: "update project dictionary", cause }),
          }),
      ),
    });
  });

export const makeLayer = (options?: SpeechServiceOptions) =>
  Layer.effect(SpeechService, make(options));
export const layer = makeLayer();
