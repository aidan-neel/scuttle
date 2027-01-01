import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import {
  DEFAULT_SPEECH_MODEL_ID,
  DEFAULT_SPEECH_SETTINGS,
  DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
  SPEECH_STREAM_PATH,
  type SpeechStreamEvent,
} from "@scuttle/contracts";
import { encodeSpeechPcmRequest } from "@scuttle/shared/speech";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../../src/config.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { startScuttleServer } from "../../src/server.ts";
import { listNativeSpeechGpuDevices, loadNativeSpeechModel } from "../../src/speech/native.ts";
import { getSpeechModel } from "../../src/speech/model.ts";
import * as SpeechModelStore from "../../src/speech/SpeechModelStore.ts";
import * as SpeechService from "../../src/speech/SpeechService.ts";
import { createVoiceSocketSession } from "../../src/speech/speechStream.ts";
import { removeDir } from "../support/removeDir.ts";
import { bearer, signedInFetch } from "../support/signedIn.ts";

const tempDirs: string[] = [];

const makeTempDir = () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-speech-svc-"));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of tempDirs.splice(0, tempDirs.length)) {
    removeDir(dir);
  }
});

const fakeSpeechLayer = (
  loadNativeModel: typeof loadNativeSpeechModel,
  overrides: { readonly standaloneBinary?: boolean; readonly onGpuDiscovery?: () => void } = {},
) => {
  const dataDir = makeTempDir();
  const defaultModel = getSpeechModel(DEFAULT_SPEECH_MODEL_ID)!;
  const modelDir = NodePath.join(dataDir, "speech", "models");
  NodeFS.mkdirSync(modelDir, { recursive: true });
  const configLayer = ServerConfig.layer({ dbPath: ":memory:", dataDir, port: 0 });
  const sqliteLayer = Sqlite.layer.pipe(Layer.provide(configLayer));
  const storeLayer = Layer.succeed(SpeechModelStore.SpeechModelStore, {
    isReady: (model) => Effect.succeed(model.id === defaultModel.id),
    installedPath: (model) =>
      Effect.succeed(
        model.id === defaultModel.id ? NodePath.join(modelDir, model.filename) : undefined,
      ),
    download: () => Effect.succeed(NodePath.join(modelDir, "vad.gguf")),
    link: () => Effect.succeed([]),
    linkedFrom: () => Effect.succeed(undefined),
    remove: () => Effect.void,
  });
  const speechLayer = SpeechService.makeLayer({
    platform: "linux",
    architecture: "x64",
    libc: "gnu",
    listGpuDevices: async () => {
      overrides.onGpuDiscovery?.();
      return [{ id: "gpu", name: "Test GPU" }];
    },
    loadNativeModel,
    ...(overrides.standaloneBinary === undefined
      ? {}
      : { standaloneBinary: overrides.standaloneBinary }),
  }).pipe(Layer.provide(sqliteLayer), Layer.provide(storeLayer));
  return Layer.mergeAll(configLayer, sqliteLayer, storeLayer, speechLayer);
};

describe("SpeechService and speechRoutes", () => {
  test("preparation returns only the failed stage and releases the worker for retry", async () => {
    let attempts = 0;
    const layer = fakeSpeechLayer(async () => {
      attempts++;
      if (attempts === 1) {
        throw new SpeechService.SpeechOperationError({
          operation: "native engine startup",
          cause: "Cannot load library from https://example.test/?token=private",
        });
      }
      throw new Error("Bad weights at https://example.test/?token=private");
    });
    await Effect.runPromise(
      Effect.gen(function* () {
        const speech = yield* SpeechService.SpeechService;
        const preparation = yield* Effect.flip(speech.prepareModel);
        expect(preparation.message).toBe(
          "Speech engine could not start. Repair or reinstall Scuttle.",
        );
        const transcription = yield* Effect.flip(
          speech.transcribe(new Uint8Array(64), DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS),
        );
        expect(transcription.message).toBe("Speech engine could not load the selected model.");
      }).pipe(Effect.provide(layer)),
    );
    expect(attempts).toBe(2);
  });

  test("serves status, models, settings round-trip, and project dictionary round-trip via HTTP", async () => {
    const tmpDir = makeTempDir();
    const server = await startScuttleServer({
      port: 0,
      dbPath: NodePath.join(tmpDir, "state.sqlite"),
      dataDir: tmpDir,
      seedCwdProject: false,
    });
    const fetch = signedInFetch(server);

    try {
      const statusRes = await fetch(`${server.url}/api/speech/status`);
      expect(statusRes.status).toBe(200);
      const status = (await statusRes.json()) as {
        supported: boolean;
        state?: string;
        modelId?: string;
      };
      expect(status.supported).toBe(true);
      expect(status.state).toBe("missing-model");
      expect(status.modelId).toBe(DEFAULT_SPEECH_MODEL_ID);

      const modelsRes = await fetch(`${server.url}/api/speech/models?benchmarks=1`);
      expect(modelsRes.status).toBe(200);
      const modelsBody = (await modelsRes.json()) as {
        models: Array<{ id: string; benchmark?: unknown; state: string }>;
      };
      expect(modelsBody.models.length).toBeGreaterThan(5);
      expect(modelsBody.models[0]?.benchmark).toBeDefined();

      const settingsRes = await fetch(`${server.url}/api/speech/settings`);
      expect(settingsRes.status).toBe(200);
      expect(await settingsRes.json()).toEqual(DEFAULT_SPEECH_SETTINGS);

      const putSettingsRes = await fetch(`${server.url}/api/speech/settings`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          language: "en",
          removeFillerWords: false,
          customWords: [{ term: "T3 Code", aliases: ["TJ Joat"] }],
        }),
      });
      expect(putSettingsRes.status).toBe(200);
      const updatedSettings = (await putSettingsRes.json()) as typeof DEFAULT_SPEECH_SETTINGS;
      expect(updatedSettings.language).toBe("en");
      expect(updatedSettings.removeFillerWords).toBe(false);
      expect(updatedSettings.customWords).toEqual([{ term: "T3 Code", aliases: ["TJ Joat"] }]);

      const getAgainRes = await fetch(`${server.url}/api/speech/settings`);
      expect(await getAgainRes.json()).toEqual(updatedSettings);

      const dictGetRes = await fetch(`${server.url}/api/speech/projects/proj-1/dictionary`);
      expect(dictGetRes.status).toBe(200);
      expect(await dictGetRes.json()).toEqual({ projectId: "proj-1", words: [] });

      const dictPutRes = await fetch(`${server.url}/api/speech/projects/proj-1/dictionary`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          words: [{ term: "Scuttle", aliases: ["skuttle"] }],
        }),
      });
      expect(dictPutRes.status).toBe(200);
      expect(await dictPutRes.json()).toEqual({
        projectId: "proj-1",
        words: [{ term: "Scuttle", aliases: ["skuttle"] }],
      });

      const dictGetAfter = await fetch(`${server.url}/api/speech/projects/proj-1/dictionary`);
      expect(await dictGetAfter.json()).toEqual({
        projectId: "proj-1",
        words: [{ term: "Scuttle", aliases: ["skuttle"] }],
      });
    } finally {
      await server.stop();
    }
  });

  test("reports speech unsupported in a standalone binary without spawning GPU discovery", async () => {
    let discoveries = 0;
    const testLayer = fakeSpeechLayer(
      async () => {
        throw new Error("a standalone binary must not load a speech model");
      },
      { standaloneBinary: true, onGpuDiscovery: () => void (discoveries += 1) },
    );

    const status = await Effect.runPromise(
      Effect.flatMap(SpeechService.SpeechService, (speech) => speech.status).pipe(
        Effect.provide(testLayer),
      ),
    );

    expect(status).toEqual({
      supported: false,
      reason: "voice transcription is not available in the scuttle CLI",
    });
    expect(discoveries).toBe(0);
  });

  test("applies customWords and fillerWords to batch transcription and streaming previews", async () => {
    const testLayer = fakeSpeechLayer(async () => ({
      backend: "cpu",
      languages: ["en"],
      supportsStreaming: true,
      supportsLongForm: true,
      supportsTranslation: false,
      supportsVocabulary: false,
      begin: async () => undefined,
      feed: async () => ({
        revision: 1,
        text: { committed: "Um open TJ Joat", tentative: " uh now" },
      }),
      finish: async () => "Um open TJ Joat, uh, please.",
      reset: async () => undefined,
      transcribe: async () => ({ text: "Uh, ask TJ Joat about, um, this." }),
      dispose: async () => undefined,
    }));

    const pcm = new Float32Array(1600);
    const pcmBytes = new Uint8Array(pcm.buffer);
    const txOptions = {
      ...DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
      speechLanguage: "en",
      speechCustomWords: [{ term: "T3 Code", aliases: ["TJ Joat"] }],
      speechRemoveFillerWords: true,
    };

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const speech = yield* SpeechService.SpeechService;
        const batch = yield* speech.transcribe(pcmBytes, txOptions);
        const streamed = yield* Effect.scoped(
          Effect.gen(function* () {
            const stream = yield* speech.startStream(txOptions);
            const update = yield* stream.feed(pcmBytes);
            const final = yield* stream.finish;
            return { update, final };
          }),
        );
        return { batch, streamed };
      }).pipe(Effect.provide(testLayer)),
    );

    expect(result.batch).toBe("ask T3 Code about, this.");
    expect(result.streamed.update.text).toEqual({
      committed: "open T3 Code",
      tentative: " now",
    });
    expect(result.streamed.final).toBe("open T3 Code, please.");
  });

  test("dictation started while the model is still loading waits for it instead of failing as busy", async () => {
    const loaded = Promise.withResolvers<void>();
    let loads = 0;
    const layer = fakeSpeechLayer(async () => {
      loads += 1;
      await loaded.promise;
      return {
        backend: "cpu",
        languages: ["en"],
        supportsStreaming: true,
        supportsLongForm: true,
        supportsTranslation: false,
        supportsVocabulary: false,
        begin: async () => undefined,
        feed: async () => ({ revision: 1, text: { committed: "", tentative: "" } }),
        finish: async () => "streamed",
        reset: async () => undefined,
        transcribe: async () => ({ text: "batched" }),
        dispose: async () => undefined,
      };
    });
    const pcm = new Uint8Array(new Float32Array(1600).buffer);

    const heard = await Effect.runPromise(
      Effect.gen(function* () {
        const speech = yield* SpeechService.SpeechService;
        const preparing = yield* Effect.forkChild(speech.prepareModel);
        yield* Effect.yieldNow;
        const batch = yield* Effect.forkChild(
          speech.transcribe(pcm, DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS),
        );
        const stream = yield* Effect.forkChild(
          Effect.scoped(
            speech
              .startStream(DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS)
              .pipe(Effect.flatMap((session) => session.finish)),
          ),
        );
        yield* Effect.yieldNow;
        loaded.resolve();
        yield* Fiber.join(preparing);
        return [yield* Fiber.join(batch), yield* Fiber.join(stream)];
      }).pipe(Effect.provide(layer)),
    );

    expect(heard).toEqual(["batched", "streamed"]);
    expect(loads).toBe(1);
  });

  test("retries a failed GPU batch transcription on the CPU with the vocabulary and language hint", async () => {
    const loads: string[] = [];
    const disposed: string[] = [];
    const transcribeOptions: unknown[] = [];
    const testLayer = fakeSpeechLayer(async (_path, _signal, _moduleUrl, acceleration = "auto") => {
      loads.push(acceleration);
      const backend = acceleration === "cpu" ? "cpu" : "Metal";
      return {
        backend,
        languages: ["en-US"],
        supportsStreaming: false,
        supportsLongForm: true,
        supportsTranslation: false,
        supportsVocabulary: true,
        begin: async () => undefined,
        feed: async () => ({ revision: 1, text: null }),
        finish: async () => "",
        reset: async () => undefined,
        transcribe: async (_pcm, options) => {
          if (backend !== "cpu") throw new Error("GPU inference failed");
          transcribeOptions.push(options);
          return { text: "Ask TJ Joat about Skuttle." };
        },
        dispose: async () => {
          disposed.push(backend);
        },
      };
    });

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const speech = yield* SpeechService.SpeechService;
        const text = yield* speech.transcribe(new Uint8Array(new Float32Array(1600).buffer), {
          ...DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
          speechLanguage: "en",
          speechHints: ["Scuttle"],
          speechCustomWords: [{ term: "T3 Code", aliases: ["TJ Joat"] }],
        });
        const status = yield* speech.status;
        return { text, status };
      }).pipe(Effect.provide(testLayer)),
    );

    expect(loads).toEqual(["auto", "cpu"]);
    expect(disposed).toContain("Metal");
    expect(transcribeOptions).toEqual([
      { timestamps: "none", language: "en-US", vocabulary: ["Scuttle", "T3 Code"] },
    ]);
    expect(result.text).toBe("Ask T3 Code about Skuttle.");
    expect(result.status).toMatchObject({ state: "ready", benchmarkTier: "cpu" });
  });

  test("handles /ws/voice streaming WebSocket protocol and errors cleanly", async () => {
    const tmpDir = makeTempDir();
    const server = await startScuttleServer({
      port: 0,
      dbPath: NodePath.join(tmpDir, "state.sqlite"),
      dataDir: tmpDir,
      seedCwdProject: false,
    });

    try {
      const wsUrl = server.url.replace("http://", "ws://") + SPEECH_STREAM_PATH;
      const events: SpeechStreamEvent[] = [];
      const closed = await new Promise<{ code: number }>((resolve, reject) => {
        const ws = new WebSocket(wsUrl, { headers: bearer(server.authToken) });
        ws.addEventListener("open", () => {
          ws.send(JSON.stringify({ type: "finish" }));
        });
        ws.addEventListener("message", (event) => {
          events.push(JSON.parse(String(event.data)) as SpeechStreamEvent);
        });
        ws.addEventListener("close", (event) => {
          resolve({ code: event.code });
        });
        ws.addEventListener("error", (err) => reject(err));
      });

      expect(closed.code).toBe(1008);
      expect(events).toEqual([
        { type: "error", message: "Start speech transcription before finishing." },
      ]);
    } finally {
      await server.stop();
    }
  });

  test("routes /api/speech/transcribe and lists native GPU devices via Bun IPC", async () => {
    const tmpDir = makeTempDir();
    const server = await startScuttleServer({
      port: 0,
      dbPath: NodePath.join(tmpDir, "state.sqlite"),
      dataDir: tmpDir,
      seedCwdProject: false,
    });
    const fetch = signedInFetch(server);

    try {
      const body = encodeSpeechPcmRequest(new Uint8Array(64), DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS);
      const res = await fetch(`${server.url}/api/speech/transcribe`, {
        method: "POST",
        body,
      });
      expect(res.status).toBe(404);

      const invalidRes = await fetch(`${server.url}/api/speech/transcribe`, {
        method: "POST",
        body: new Uint8Array([1, 2]),
      });
      expect(invalidRes.status).toBe(400);
    } finally {
      await server.stop();
    }

    const devices = await listNativeSpeechGpuDevices();
    expect(Array.isArray(devices)).toBe(true);
  });

  test("createVoiceSocketSession exports cleanly", () => {
    expect(typeof createVoiceSocketSession).toBe("function");
  });
});
