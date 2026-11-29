import { describe, expect, test } from "bun:test";
import { DEFAULT_SPEECH_SETTINGS, type SpeechStatus } from "@scuttle/contracts";
import {
  createVoiceController,
  isSpeechModelReady,
  type VoiceSpeechApi,
} from "@/speech/voiceController.ts";
import type { VoiceSession, VoiceSessionInput } from "@/speech/voiceSession.ts";

const READY: Extract<SpeechStatus, { supported: true }> = {
  supported: true,
  state: "ready",
  modelId: "m",
  model: "Model",
  size: 1,
  supportsStreaming: false,
  supportsBufferedStreaming: false,
  supportsModelLinking: false,
  supportsTranslation: false,
  languages: ["en"],
  supportsLanguageDetection: false,
  acceleration: "auto",
  benchmarkTier: "cpu",
  modelUnloadTimeout: "min_15",
  gpuDevices: [],
};
const MISSING: SpeechStatus = { ...READY, state: "missing-model" };
const TARGET = "composer";

function harness(input: {
  readonly statuses: ReadonlyArray<SpeechStatus>;
  readonly session?: (options: VoiceSessionInput) => Promise<VoiceSession>;
  readonly prepare?: () => Promise<void>;
}) {
  const statuses = [...input.statuses];
  let current = statuses[0] ?? READY;
  let sessionsStarted = 0;
  const inserted: string[] = [];
  const api: VoiceSpeechApi = {
    getStatus: async () => {
      current = statuses.shift() ?? current;
      return current;
    },
    getSettings: async () => ({ ...DEFAULT_SPEECH_SETTINGS, soundCuesEnabled: false }),
    prepare: input.prepare ?? (async () => undefined),
    updateSettings: async () => DEFAULT_SPEECH_SETTINGS,
    getProjectDictionary: async (projectId) => ({ projectId, words: [] }),
    updateProjectDictionary: async (projectId, words) => ({ projectId, words }),
  };
  const controller = createVoiceController({
    hasFocus: () => true,
    setHud: () => undefined,
    copyText: async () => undefined,
    speechApi: async () => api,
    startSession: async (options) => {
      sessionsStarted += 1;
      return input.session
        ? input.session(options)
        : { finish: async () => "hello", cancel: () => undefined };
    },
  });
  controller.registerTarget({
    id: TARGET,
    root: () => null,
    insert: (text) => inserted.push(text),
    submit: () => undefined,
  });
  return { controller, inserted, sessionsStarted: () => sessionsStarted };
}

describe("isSpeechModelReady", () => {
  test("treats ready and busy transcribing states as ready and missing-model as not ready", () => {
    expect(isSpeechModelReady(READY)).toBe(true);
    expect(isSpeechModelReady({ ...READY, state: "transcribing" })).toBe(true);
    expect(isSpeechModelReady(MISSING)).toBe(false);
    expect(isSpeechModelReady(null)).toBe(false);
    expect(isSpeechModelReady({ supported: false, reason: "no" })).toBe(false);
  });
});

describe("voice controller model readiness gate", () => {
  test("opens setup instead of recording when a cached ready status is now missing-model", async () => {
    const { controller, sessionsStarted } = harness({ statuses: [READY, MISSING] });
    await controller.refresh();
    expect(controller.getSnapshot().status).toEqual(READY);

    await controller.start("inline", TARGET);

    const snapshot = controller.getSnapshot();
    expect(sessionsStarted()).toBe(0);
    expect(snapshot.setupOpen).toBe(true);
    expect(snapshot.phase.kind).toBe("idle");
  });

  test("opens setup on the first start when no status is cached and the model is missing", async () => {
    const { controller, sessionsStarted } = harness({ statuses: [MISSING] });

    await controller.start("inline", TARGET);

    expect(sessionsStarted()).toBe(0);
    expect(controller.getSnapshot().setupOpen).toBe(true);
  });

  test("records and inserts the transcript when the fresh status is ready", async () => {
    const { controller, inserted, sessionsStarted } = harness({ statuses: [READY, READY] });
    await controller.refresh();

    await controller.start("inline", TARGET);
    expect(controller.getSnapshot().phase.kind).toBe("recording");
    await controller.stop();

    expect(sessionsStarted()).toBe(1);
    expect(inserted).toEqual(["hello"]);
    expect(controller.getSnapshot().setupOpen).toBe(false);
  });

  test("reports unsupported speech as an error without opening setup", async () => {
    const { controller } = harness({ statuses: [{ supported: false, reason: "No speech here." }] });

    await controller.start("inline", TARGET);

    const { phase, setupOpen } = controller.getSnapshot();
    expect(setupOpen).toBe(false);
    expect(phase.kind === "error" && phase.message).toBe("No speech here.");
  });

  test("opens setup when starting the session fails and the model is now missing", async () => {
    const { controller } = harness({
      statuses: [READY, READY, MISSING],
      session: () => Promise.reject(new Error("model file not found")),
    });
    await controller.refresh();

    await controller.start("inline", TARGET);

    const snapshot = controller.getSnapshot();
    expect(snapshot.setupOpen).toBe(true);
    expect(snapshot.phase.kind).toBe("idle");
  });

  test("shows the error when starting the session fails but the model is still ready", async () => {
    const { controller } = harness({
      statuses: [READY, READY, READY],
      session: () => Promise.reject(new Error("boom")),
    });
    await controller.refresh();

    await controller.start("inline", TARGET);

    const snapshot = controller.getSnapshot();
    expect(snapshot.setupOpen).toBe(false);
    expect(snapshot.phase.kind).toBe("error");
  });

  test("opens setup when transcription fails because the model was removed mid-recording", async () => {
    const { controller, inserted } = harness({
      statuses: [READY, READY, MISSING],
      session: async () => ({
        finish: () => Promise.reject(new Error("model missing")),
        cancel: () => undefined,
      }),
    });
    await controller.refresh();

    await controller.start("inline", TARGET);
    await controller.stop();

    const snapshot = controller.getSnapshot();
    expect(inserted).toEqual([]);
    expect(snapshot.setupOpen).toBe(true);
    expect(snapshot.phase.kind).toBe("idle");
  });

  test("cancels recording and opens setup when warming the model fails because it is missing", async () => {
    let cancelled = 0;
    const { controller } = harness({
      statuses: [READY, READY, MISSING],
      prepare: () => Promise.reject(new Error("model missing")),
      session: async () => ({
        finish: async () => "unused",
        cancel: () => {
          cancelled += 1;
        },
      }),
    });
    await controller.refresh();

    await controller.start("inline", TARGET);
    await Bun.sleep(0);

    const snapshot = controller.getSnapshot();
    expect(cancelled).toBe(1);
    expect(snapshot.setupOpen).toBe(true);
    expect(snapshot.phase.kind).toBe("idle");
  });

  test("does not open setup when dictation is cancelled while the status check is in flight", async () => {
    const { controller, sessionsStarted } = harness({ statuses: [READY, MISSING] });
    await controller.refresh();

    const starting = controller.start("inline", TARGET);
    controller.cancel();
    await starting;

    expect(sessionsStarted()).toBe(0);
    expect(controller.getSnapshot().setupOpen).toBe(false);
  });
});
