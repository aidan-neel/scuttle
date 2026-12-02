import { describe, expect, spyOn, test } from "bun:test";
import {
  DEFAULT_SPEECH_SETTINGS,
  type SpeechSettings,
  type SpeechStatus,
} from "@scuttle/contracts";
import type { SelectedMicrophone } from "@/speech/microphoneModel.ts";
import {
  createVoiceController,
  isSpeechModelReady,
  type VoiceSpeechApi,
} from "@/speech/voiceController.ts";
import type { VoiceOrigin } from "@/speech/voiceModel.ts";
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
  readonly microphone?: SelectedMicrophone;
  readonly settings?: Partial<SpeechSettings>;
  readonly prepare?: () => Promise<void>;
}) {
  const statuses = [...input.statuses];
  let current = statuses[0] ?? READY;
  let sessionsStarted = 0;
  let submitted = 0;
  const inserted: string[] = [];
  const api: VoiceSpeechApi = {
    getStatus: async () => {
      current = statuses.shift() ?? current;
      return current;
    },
    getSettings: async () => ({
      ...DEFAULT_SPEECH_SETTINGS,
      soundCuesEnabled: false,
      ...input.settings,
    }),
    prepare: input.prepare ?? (async () => undefined),
    updateSettings: async () => DEFAULT_SPEECH_SETTINGS,
    getProjectDictionary: async (projectId) => ({ projectId, words: [] }),
    updateProjectDictionary: async (projectId, words) => ({ projectId, words }),
  };
  const controller = createVoiceController({
    hasFocus: () => true,
    setHud: () => undefined,
    copyText: async () => undefined,
    saveDraft: () => undefined,
    selectedMicrophone: () => input.microphone ?? { kind: "default", id: "default", label: null },
    refreshMicrophones: async () => undefined,
    speechApi: async () => api,
    startSession: async (options) => {
      sessionsStarted += 1;
      return input.session
        ? input.session(options)
        : {
            finish: async () => "hello",
            cancel: () => undefined,
            switchMicrophone: async () => undefined,
          };
    },
  });
  controller.registerTarget({
    id: TARGET,
    root: () => null,
    insert: (text) => inserted.push(text),
    submit: () => {
      submitted += 1;
    },
  });
  return { controller, inserted, submits: () => submitted, sessionsStarted: () => sessionsStarted };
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
    expect(phase.kind === "error" && phase.problem.detail).toBe("No speech here.");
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
        switchMicrophone: async () => undefined,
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
        switchMicrophone: async () => undefined,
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

describe("voice controller outcomes", () => {
  const silent = async () => ({
    finish: async () => "  ",
    cancel: () => undefined,
    switchMicrophone: async () => undefined,
  });
  const problemOf = (controller: ReturnType<typeof harness>["controller"]) => {
    const { phase } = controller.getSnapshot();
    return phase.kind === "error" ? phase : null;
  };

  test("says no speech was detected, on the composer that dictated, when the transcript is blank", async () => {
    const { controller, inserted } = harness({ statuses: [READY], session: silent });

    await controller.start("inline", TARGET);
    await controller.stop();

    expect(inserted).toEqual([]);
    expect(problemOf(controller)?.targetId).toBe(TARGET);
    expect(problemOf(controller)?.problem).toMatchObject({
      title: "No speech detected",
      tone: "neutral",
      retry: true,
    });
  });

  test("sends the draft once when sending was requested but nothing was heard", async () => {
    const { controller, submits } = harness({ statuses: [READY], session: silent });

    await controller.start("inline", TARGET);
    controller.requestSubmit(TARGET);
    await Bun.sleep(0);

    expect(submits()).toBe(1);
    expect(problemOf(controller)?.problem.title).toBe("No speech detected");
  });

  test("does not auto-send a background draft when nothing was heard", async () => {
    const { controller, submits } = harness({
      statuses: [READY],
      session: silent,
      settings: { backgroundAutoSend: true },
    });

    await controller.start("background", TARGET);
    await controller.stop();

    expect(submits()).toBe(0);
  });

  test("leaving a notice does not touch the timer of an unrelated message", async () => {
    const { controller } = harness({ statuses: [READY] });
    const timers = spyOn(globalThis, "setTimeout");

    controller.holdError(false);

    expect(timers).not.toHaveBeenCalled();
    timers.mockRestore();
  });

  test("retries on the same composer after a problem", async () => {
    const { controller, sessionsStarted } = harness({ statuses: [READY], session: silent });
    await controller.start("inline", TARGET);
    await controller.stop();

    await controller.retry();

    expect(sessionsStarted()).toBe(2);
    expect(controller.getSnapshot().phase).toMatchObject({ kind: "recording", targetId: TARGET });
  });

  test("reports why when dictation is canceled or inserted", async () => {
    const { controller } = harness({ statuses: [READY] });
    await controller.start("inline", TARGET);
    controller.cancel();
    expect(controller.getSnapshot().outcome).toBe("canceled");

    await controller.start("inline", TARGET);
    expect(controller.getSnapshot().outcome).toBeNull();
    await controller.stop();
    expect(controller.getSnapshot().outcome).toBe("inserted");
  });
});

describe("voice controller microphones", () => {
  const YETI = { kind: "device", id: "yeti", label: "Yeti Nano" } as const;
  const record = async (
    microphone: SelectedMicrophone,
    openedId: string,
    origin: VoiceOrigin = "inline",
  ) => {
    const opened: VoiceSessionInput[] = [];
    const result = harness({
      statuses: [READY],
      microphone,
      settings: { backgroundAutoSend: true },
      session: async (options) => {
        opened.push(options);
        options.onMicrophone({ microphoneId: openedId, lost: false });
        return {
          finish: async () => "half a sentence",
          cancel: () => undefined,
          switchMicrophone: async () => undefined,
        };
      },
    });
    await result.controller.start(origin, TARGET);
    const session = opened[0];
    if (session === undefined) throw new Error("no session was started");
    return { ...result, session };
  };

  test("records with the chosen microphone and names it", async () => {
    const { controller, session } = await record(YETI, "yeti");

    expect(session.microphoneId).toBe("yeti");
    expect(controller.getSnapshot().phase).toMatchObject({ microphone: "Yeti Nano" });
    expect(controller.getSnapshot().fallback).toBeNull();
  });

  test("falls back and says so when the chosen microphone is missing", async () => {
    const { controller, session } = await record(
      { kind: "missing", label: "Yeti Nano" },
      "default",
    );

    expect(session.microphoneId).toBe("default");
    expect(controller.getSnapshot().fallback).toEqual({ wanted: "Yeti Nano", lost: false });
  });

  test("keeps recording and says so when the microphone is unplugged and another takes over", async () => {
    const { controller, session } = await record(YETI, "yeti");

    session.onMicrophone({ microphoneId: "default", lost: true });

    expect(controller.getSnapshot().phase).toMatchObject({ kind: "recording", microphone: null });
    expect(controller.getSnapshot().fallback).toEqual({ wanted: "Yeti Nano", lost: true });
  });

  test("inserts what it heard and reports the disconnect when no microphone is left", async () => {
    const { controller, inserted, session } = await record(YETI, "yeti");

    session.onMicrophoneGone();
    await Bun.sleep(0);

    const { phase } = controller.getSnapshot();
    expect(inserted).toEqual(["half a sentence"]);
    expect(phase.kind === "error" && phase.problem.title).toBe("Microphone disconnected");
  });

  test("keeps a cut-off background draft in the composer instead of auto-sending it", async () => {
    const { controller, inserted, submits, session } = await record(YETI, "yeti", "background");

    session.onMicrophoneGone();
    await Bun.sleep(0);

    expect(inserted).toEqual(["half a sentence"]);
    expect(submits()).toBe(0);
    expect(controller.getSnapshot().phase).toMatchObject({
      kind: "error",
      problem: { detail: "What it heard is in the composer. Connect one to keep dictating." },
    });
  });

  test("keeps a cut-off draft in the composer when sending is requested after the disconnect", async () => {
    const { controller, inserted, submits, session } = await record(YETI, "yeti");

    session.onMicrophoneGone();
    controller.requestSubmit(TARGET);
    await Bun.sleep(0);

    expect(inserted).toEqual(["half a sentence"]);
    expect(submits()).toBe(0);
  });

  test("auto-sends a background draft that ended normally", async () => {
    const { controller, submits } = await record(YETI, "yeti", "background");

    await controller.stop();

    expect(submits()).toBe(1);
  });

  test("clears the fallback message when dictation ends", async () => {
    const { controller } = await record({ kind: "missing", label: "Yeti Nano" }, "default");

    await controller.stop();

    expect(controller.getSnapshot().fallback).toBeNull();
  });
});
