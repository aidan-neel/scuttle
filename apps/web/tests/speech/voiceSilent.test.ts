import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { DEFAULT_SPEECH_SETTINGS, type SpeechStatus } from "@scuttle/contracts";
import { startMicMonitor } from "@/speech/browserPcmCapture.ts";
import { createVoiceController } from "@/speech/voiceController.ts";
import type { VoiceSpeechApi } from "@/speech/voicePreferences.ts";
import type { VoiceSession } from "@/speech/voiceSession.ts";

const AUDIO_APIS = ["AudioContext", "webkitAudioContext", "Audio", "HTMLAudioElement"] as const;
const TARGET = "composer";

const READY: SpeechStatus = {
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

const originals = new Map<string, PropertyDescriptor | undefined>();

const setGlobal = (name: string, descriptor: PropertyDescriptor) => {
  if (!originals.has(name)) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  }
  Object.defineProperty(globalThis, name, { configurable: true, ...descriptor });
};

afterEach(() => {
  for (const [name, descriptor] of originals) {
    if (descriptor === undefined) Reflect.deleteProperty(globalThis, name);
    else Object.defineProperty(globalThis, name, descriptor);
  }
  originals.clear();
});

describe("voice controller makes no sound", () => {
  let audioAccess: string[] = [];

  beforeEach(() => {
    audioAccess = [];
    const fakeWindow: Record<string, unknown> = {};
    for (const name of AUDIO_APIS) {
      const trap = {
        configurable: true,
        get: () => {
          audioAccess.push(name);
          return undefined;
        },
      };
      Object.defineProperty(fakeWindow, name, trap);
      setGlobal(name, trap);
    }
    setGlobal("window", { value: fakeWindow });
  });

  const harness = (finish: () => Promise<string>) => {
    const inserted: string[] = [];
    const api: VoiceSpeechApi = {
      getStatus: async () => READY,
      getSettings: async () => DEFAULT_SPEECH_SETTINGS,
      prepare: async () => undefined,
      updateSettings: async () => DEFAULT_SPEECH_SETTINGS,
      getProjectDictionary: async (projectId) => ({ projectId, words: [] }),
      updateProjectDictionary: async (projectId, words) => ({ projectId, words }),
    };
    const session: VoiceSession = {
      finish,
      cancel: () => undefined,
      switchMicrophone: async () => undefined,
    };
    const controller = createVoiceController({
      hasFocus: () => true,
      setHud: () => undefined,
      copyText: async () => undefined,
      saveDraft: () => true,
      selectedMicrophone: () => ({ kind: "default", id: "default", label: null }),
      refreshMicrophones: async () => undefined,
      speechApi: async () => api,
      startSession: async () => session,
    });
    controller.registerTarget({
      id: TARGET,
      root: () => null,
      insert: (text) => inserted.push(text),
      submit: () => undefined,
    });

    return { controller, inserted };
  };

  it("stays silent through start, stop and insert with default settings", async () => {
    const { controller, inserted } = harness(async () => "hello");
    await controller.refresh();

    await controller.start("inline", TARGET);
    expect(controller.getSnapshot().phase.kind).toBe("recording");
    await controller.stop();

    expect(inserted).toEqual(["hello"]);
    expect(audioAccess).toEqual([]);
  });

  it("stays silent when dictation is canceled", async () => {
    const { controller } = harness(async () => "hello");
    await controller.refresh();

    await controller.start("inline", TARGET);
    controller.cancel();

    expect(controller.getSnapshot().outcome).toBe("canceled");
    expect(audioAccess).toEqual([]);
  });

  it("stays silent when transcription fails", async () => {
    const { controller } = harness(async () => {
      throw new Error("boom");
    });
    await controller.refresh();

    await controller.start("inline", TARGET);
    await controller.stop();

    expect(controller.getSnapshot().phase.kind).toBe("error");
    expect(audioAccess).toEqual([]);
  });
});

describe("microphone level monitor", () => {
  let edges: Array<readonly [string, string]> = [];
  let disconnected: string[] = [];
  let gains: Array<{ value: number }> = [];

  beforeEach(() => {
    edges = [];
    disconnected = [];
    gains = [];
    const node = (name: string) => ({
      name,
      connect: (target: { readonly name: string }) => {
        edges.push([name, target.name]);
        return target;
      },
      disconnect: () => {
        disconnected.push(name);
      },
    });

    class FakeAudioContext {
      readonly destination = node("destination");
      createMediaStreamSource = () => node("source");
      createAnalyser = () => ({
        ...node("analyser"),
        fftSize: 0,
        getFloatTimeDomainData: () => undefined,
      });
      createGain = () => {
        const gain = { value: 1 };
        gains.push(gain);
        return { ...node("sink"), gain };
      };
      resume = async () => undefined;
      close = async () => undefined;
    }

    setGlobal("AudioContext", { value: FakeAudioContext });
    setGlobal("requestAnimationFrame", { value: () => 1 });
    setGlobal("cancelAnimationFrame", { value: () => undefined });
    setGlobal("navigator", {
      value: {
        mediaDevices: {
          getUserMedia: async () => ({ getTracks: () => [{ stop: () => undefined }] }),
        },
      },
    });
  });

  it("routes the analyser through a zero-gain sink instead of the speakers", async () => {
    const monitor = await startMicMonitor({ microphoneId: "default", onLevel: () => undefined });

    expect(edges).toEqual([
      ["source", "analyser"],
      ["analyser", "sink"],
      ["sink", "destination"],
    ]);
    expect(gains.map((gain) => gain.value)).toEqual([0]);

    monitor.stop();

    expect(disconnected).toContain("sink");
  });
});
