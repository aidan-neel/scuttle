import type { SpeechAcceleration, SpeechModelUnloadTimeout } from "@scuttle/contracts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { getSpeechModel, type SpeechModel } from "./model.ts";
import { loadNativeSpeechModel, type LoadedNativeSpeechModel } from "./native.ts";
import { SILERO_VAD } from "./silero.ts";
import type { ActiveDownloadState } from "./speechCatalogOps.ts";
import {
  MAX_SPEECH_DURATION_SECONDS,
  SpeechBusyError,
  SpeechDownloadCancelledError,
  type SpeechError,
  SpeechModelNotFoundError,
  toSpeechError,
} from "./speechErrors.ts";
import type * as SpeechModelStore from "./SpeechModelStore.ts";

const UNLOAD_MILLISECONDS: Record<Exclude<SpeechModelUnloadTimeout, "never">, number> = {
  immediately: 0,
  min_2: 2 * 60_000,
  min_5: 5 * 60_000,
  min_10: 10 * 60_000,
  min_15: 15 * 60_000,
  hour_1: 60 * 60_000,
};

/** Matches how long a model may take to load, which is what dictation usually waits for. */
const DICTATION_WAIT = "2 minutes";

interface SpeechRuntimeConfig {
  readonly store: SpeechModelStore.SpeechModelStore["Service"];
  readonly loadNativeModel: typeof loadNativeSpeechModel;
  readonly moduleUrl?: string | undefined;
}

export const createSpeechRuntime = (config: SpeechRuntimeConfig) =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope;
    const clock = yield* Clock.Clock;
    const now = () => clock.currentTimeMillisUnsafe();

    let model: LoadedNativeSpeechModel | undefined;
    let loadedModelId: string | undefined;
    let loadedAcceleration: string | undefined;
    let autoCpuModel: string | undefined;
    let loading: Promise<LoadedNativeSpeechModel> | undefined;
    let downloading:
      | (ActiveDownloadState & {
          downloaded: number;
          verifying: boolean;
          readonly fiber: Deferred.Deferred<Fiber.Fiber<string, SpeechError>>;
        })
      | undefined;
    let activeTranscriptions = 0;
    let activeOperation: Promise<unknown> | undefined;
    let closing = false;
    const lifetime = new AbortController();
    let unloadTimeout: SpeechModelUnloadTimeout = "min_15";
    let silenceRetryAt = 0;

    const operationBusy = () => Boolean(activeOperation || downloading);

    const unloadRequests = yield* Queue.sliding<{ deadline: number } | null>(1);
    const clearUnloadTimer = () => Queue.offerUnsafe(unloadRequests, null);
    const scheduleUnload = (minimumDelayMs = 0) => {
      clearUnloadTimer();
      if (!model || closing || unloadTimeout === "never") return;
      Queue.offerUnsafe(unloadRequests, {
        deadline: now() + Math.max(minimumDelayMs, UNLOAD_MILLISECONDS[unloadTimeout]),
      });
    };

    const forgetModel = (target: LoadedNativeSpeechModel) => {
      if (model !== target) return;
      model = undefined;
      loadedModelId = undefined;
      loadedAcceleration = undefined;
    };

    const disposeModel = async () => {
      const target = model;
      if (!target) return;
      forgetModel(target);
      await target.dispose();
    };

    const dropModel = (target: LoadedNativeSpeechModel) => {
      forgetModel(target);
      void Promise.resolve()
        .then(() => target.dispose())
        .catch(() => undefined);
    };

    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        closing = true;
        clearUnloadTimer();
        lifetime.abort();
        await disposeModel();
      }),
    );

    yield* Stream.fromQueue(unloadRequests).pipe(
      Stream.switchMap((request) =>
        request === null
          ? Stream.empty
          : Stream.fromEffect(
              Effect.gen(function* () {
                yield* Effect.sleep(Math.max(0, request.deadline - now()));
                if (closing) return;
                if (operationBusy() || activeTranscriptions || loading) {
                  scheduleUnload(1000);
                  return;
                }
                yield* Effect.promise(() => disposeModel().catch(() => undefined)).pipe(
                  Effect.uninterruptible,
                );
              }),
            ),
      ),
      Stream.runDrain,
      Effect.forkScoped,
    );

    const acquireSilenceModel = Effect.fn("SpeechService.acquireSilenceModel")(function* (
      purpose: "installation" | "recording",
    ) {
      if (purpose === "recording" && now() < silenceRetryAt) return undefined;
      const path = yield* config.store.download(SILERO_VAD).pipe(
        Effect.timeout(purpose === "recording" ? "15 seconds" : "2 minutes"),
        Effect.orElseSucceed(() => undefined),
      );
      if (path !== undefined) {
        silenceRetryAt = 0;
        return path;
      }
      silenceRetryAt = now() + 10 * 60_000;
      yield* Effect.logWarning("Silero unavailable; using raw audio with bounded ASR processing.");
    });

    const downloadFiber = Effect.fn("SpeechService.downloadFiber")(function* (modelId: string) {
      const definition = getSpeechModel(modelId);
      if (!definition) return yield* new SpeechModelNotFoundError({ modelId });
      if (closing || activeOperation || (downloading && downloading.modelId !== modelId)) {
        return yield* new SpeechBusyError({ operation: "model download" });
      }
      if (downloading) return yield* Deferred.await(downloading.fiber);
      const transfer = {
        modelId,
        downloaded: 0,
        verifying: false,
        fiber: Deferred.makeUnsafe<Fiber.Fiber<string, SpeechError>>(),
      };
      downloading = transfer;
      const fiber = yield* config.store
        .download(definition, {
          onProgress: (downloaded) => {
            transfer.downloaded = downloaded;
            transfer.verifying = false;
          },
          onVerificationStart: () => {
            transfer.verifying = true;
          },
        })
        .pipe(
          (modelDownload) =>
            Effect.all([modelDownload, acquireSilenceModel("installation")], { concurrency: 2 }),
          Effect.map(([modelPath]) => modelPath),
          Effect.mapError((cause) => toSpeechError("model download", cause)),
          Effect.forkIn(scope),
        );
      fiber.addObserver(() => {
        if (downloading !== transfer) return;
        downloading = undefined;
        scheduleUnload();
      });
      yield* Deferred.succeed(transfer.fiber, fiber);
      return fiber;
    }, Effect.uninterruptible);

    const download = Effect.fn("SpeechService.download")(function* (modelId: string) {
      const exit = yield* Fiber.await(yield* downloadFiber(modelId));
      if (Exit.isSuccess(exit)) return exit.value;
      return yield* Cause.hasInterruptsOnly(exit.cause)
        ? new SpeechDownloadCancelledError({ modelId })
        : Effect.failCause(exit.cause);
    });

    const cancelDownload = (modelId: string) =>
      Effect.suspend(() =>
        downloading?.modelId === modelId
          ? Deferred.await(downloading.fiber).pipe(Effect.flatMap(Fiber.interrupt))
          : Effect.void,
      );

    const loadModel = async (
      modelPath: string,
      definition: SpeechModel,
      signal = lifetime.signal,
      requestedAcceleration: SpeechAcceleration = "auto",
    ): Promise<LoadedNativeSpeechModel> => {
      const acceleration =
        requestedAcceleration === "auto" && autoCpuModel === definition.id
          ? "cpu"
          : requestedAcceleration;
      if (model && loadedModelId === definition.id && loadedAcceleration === acceleration) {
        scheduleUnload();
        return model;
      }
      if (loading) return loading;
      await disposeModel();
      signal.throwIfAborted();
      const pending = config
        .loadNativeModel(modelPath, signal, config.moduleUrl, acceleration)
        .then(async (loaded) => {
          if (closing || signal.aborted) {
            await loaded.dispose();
            signal.throwIfAborted();
            throw new SpeechBusyError({ operation: "model preparation" });
          }
          model = loaded;
          loadedModelId = definition.id;
          loadedAcceleration = acceleration;
          scheduleUnload();
          return loaded;
        });
      const release = () => {
        if (loading === pending) loading = undefined;
      };
      loading = pending;
      signal.addEventListener("abort", release, { once: true });
      try {
        return await pending;
      } finally {
        signal.removeEventListener("abort", release);
        release();
      }
    };

    const nextFreeMoment = (operation: string): Effect.Effect<void, SpeechBusyError> =>
      Effect.suspend(() => {
        if (closing || downloading) return Effect.fail(new SpeechBusyError({ operation }));
        const running = activeOperation;
        if (running === undefined) return Effect.void;
        return Effect.promise(() => running).pipe(Effect.andThen(nextFreeMoment(operation)));
      });

    /**
     * Dictation starts while the model is still being prepared, or while the previous run winds
     * down, so it queues behind that work instead of failing as busy.
     */
    const waitUntilFree = (operation: string): Effect.Effect<void, SpeechBusyError> =>
      nextFreeMoment(operation).pipe(
        Effect.timeoutOrElse({
          duration: DICTATION_WAIT,
          orElse: () => Effect.fail(new SpeechBusyError({ operation })),
        }),
      );

    const exclusive = <A, E, R>(operation: string, effect: Effect.Effect<A, E, R>) =>
      Effect.uninterruptibleMask((restore) =>
        Effect.suspend<A, E | SpeechBusyError, R>(() => {
          if (closing || operationBusy()) return Effect.fail(new SpeechBusyError({ operation }));
          const gate = Promise.withResolvers<void>();
          activeOperation = gate.promise;
          return restore(effect).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                if (activeOperation === gate.promise) activeOperation = undefined;
                scheduleUnload(
                  operation === "model preparation" ? MAX_SPEECH_DURATION_SECONDS * 1000 : 0,
                );
                gate.resolve();
              }),
            ),
          );
        }),
      );

    const acquireSlot = (
      operation: string,
      released: ReturnType<typeof Promise.withResolvers<void>>,
    ): Effect.Effect<void, SpeechError, Scope.Scope> =>
      waitUntilFree(operation).pipe(Effect.andThen(takeSlot(operation, released)));

    const takeSlot = (
      operation: string,
      released: ReturnType<typeof Promise.withResolvers<void>>,
    ): Effect.Effect<void, SpeechError, Scope.Scope> =>
      Effect.acquireRelease(
        Effect.suspend(() => {
          if (closing || operationBusy()) return Effect.fail(new SpeechBusyError({ operation }));
          activeOperation = released.promise;
          activeTranscriptions += 1;
          return Effect.void;
        }),
        () =>
          Effect.sync(() => {
            activeTranscriptions -= 1;
            if (activeOperation === released.promise) activeOperation = undefined;
            scheduleUnload();
            released.resolve();
          }),
      );

    return {
      lifetimeSignal: lifetime.signal,
      get loadedModelId() {
        return loadedModelId;
      },
      get loadedAcceleration() {
        return loadedAcceleration;
      },
      get loadedBackend() {
        return model?.backend;
      },
      get autoCpuModel() {
        return autoCpuModel;
      },
      get downloading() {
        return downloading;
      },
      get activeTranscriptions() {
        return activeTranscriptions;
      },
      syncSettings: (
        modelId: string,
        acceleration: SpeechAcceleration,
        nextUnload: SpeechModelUnloadTimeout,
      ) => {
        if (modelId !== autoCpuModel || acceleration !== "auto") {
          autoCpuModel = undefined;
        }
        if (unloadTimeout !== nextUnload) {
          unloadTimeout = nextUnload;
          scheduleUnload();
        }
      },
      markAutoCpu: (id: string) => {
        autoCpuModel = id;
      },
      adjustActiveTranscriptions: (delta: number) => {
        activeTranscriptions += delta;
      },
      waitForPendingLoad: () => loading?.then(() => undefined) ?? Promise.resolve(),
      disposeModel,
      dropModel,
      forgetModel,
      loadModel,
      acquireSilenceModel,
      download,
      cancelDownload,
      exclusive,
      acquireSlot,
      waitUntilFree,
    };
  });
