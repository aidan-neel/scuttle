import { describe, expect, test } from "bun:test";
import { DEFAULT_SPEECH_SETTINGS, type SpeechStatus } from "@scuttle/contracts";
import { createVoiceController, type VoiceSpeechApi } from "@/speech/voiceController.ts";
import { ownsVoicePhase } from "@/speech/voiceModel.ts";
import type { VoiceSession } from "@/speech/voiceSession.ts";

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

const A = "thread:a";
const B = "thread:b";

function rig(
  transcript: () => Promise<string> = async () => "hello",
  switchMicrophone: () => Promise<void> = async () => undefined,
  draftsSaved = true,
) {
  const log: string[] = [];
  const drafts: Array<{ id: string; text: string }> = [];
  const copied: string[] = [];
  let onMicrophone: (opened: { microphoneId: string; lost: boolean }) => void = () => undefined;
  const api: VoiceSpeechApi = {
    getStatus: async () => READY,
    getSettings: async () => ({ ...DEFAULT_SPEECH_SETTINGS, soundCuesEnabled: false }),
    prepare: async () => undefined,
    updateSettings: async () => DEFAULT_SPEECH_SETTINGS,
    getProjectDictionary: async (projectId) => ({ projectId, words: [] }),
    updateProjectDictionary: async (projectId, words) => ({ projectId, words }),
  };
  const controller = createVoiceController({
    hasFocus: () => true,
    setHud: () => undefined,
    copyText: async (text) => void copied.push(text),
    saveDraft: (id, text) => {
      drafts.push({ id, text });
      return draftsSaved;
    },
    selectedMicrophone: () => ({ kind: "default", id: "default", label: null }),
    refreshMicrophones: async () => undefined,
    speechApi: async () => api,
    startSession: async (options): Promise<VoiceSession> => {
      onMicrophone = options.onMicrophone;
      return {
        finish: transcript,
        cancel: () => undefined,
        switchMicrophone,
      };
    },
  });
  const mount = (id: string) =>
    controller.registerTarget({
      id,
      root: () => null,
      insert: (text) => void log.push(`insert ${id} ${text}`),
      submit: () => void log.push(`submit ${id}`),
    });
  const opened = () => onMicrophone({ microphoneId: "yeti", lost: false });
  return { controller, mount, log, drafts, copied, opened };
}

const rigWithSwitch = (switchMicrophone: () => Promise<void>) =>
  rig(async () => "hello", switchMicrophone);

describe("a dictation stays with the composer where it started", () => {
  test("sends only to the composer that dictated, never to the one on screen now", async () => {
    const { controller, mount, log, drafts } = rig();
    const unmountA = mount(A);
    await controller.start("inline", A);
    controller.requestSubmit(A);
    unmountA();
    mount(B);
    await Bun.sleep(0);
    await Bun.sleep(0);

    expect(log).toEqual([]);
    expect(drafts).toEqual([{ id: A, text: "hello" }]);
  });

  test("does not send another composer's draft when nothing was heard", async () => {
    const { controller, mount, log, drafts } = rig(async () => "  ");
    const unmountA = mount(A);
    await controller.start("inline", A);
    controller.requestSubmit(A);
    unmountA();
    mount(B);
    await Bun.sleep(0);
    await Bun.sleep(0);

    expect(log).toEqual([]);
    expect(drafts).toEqual([]);
  });

  test("inserts into the composer that dictated when it is still mounted beside another", async () => {
    const { controller, mount, log } = rig();
    mount(A);
    mount(B);
    await controller.start("inline", A);
    await controller.stop();

    expect(log).toEqual([`insert ${A} hello`]);
  });

  test("writes to the saved draft and says where, when the composer is gone", async () => {
    const { controller, mount, log, drafts } = rig();
    const unmountA = mount(A);
    await controller.start("inline", A);
    unmountA();
    mount(B);
    await controller.stop();

    expect(log).toEqual([]);
    expect(drafts).toEqual([{ id: A, text: "hello" }]);
    expect(controller.getSnapshot().notice).toEqual({
      message: "Dictation saved to a draft.",
      draftId: A,
    });
  });

  test("copies the transcript instead of claiming a draft when the draft could not be saved", async () => {
    const { controller, mount, copied } = rig(
      async () => "hello",
      async () => undefined,
      false,
    );
    const unmountA = mount(A);
    await controller.start("inline", A);
    unmountA();
    await controller.stop();
    await Bun.sleep(0);

    expect(copied).toEqual(["hello"]);
    expect(controller.getSnapshot().notice).toEqual({
      message: "Couldn’t save a draft. Transcript copied to clipboard.",
      draftId: null,
    });
  });

  test("delivers to the composer when it is mounted again before the transcript arrives", async () => {
    const { controller, mount, log, drafts } = rig();
    const unmountA = mount(A);
    await controller.start("inline", A);
    unmountA();
    mount(A);
    await controller.stop();

    expect(log).toEqual([`insert ${A} hello`]);
    expect(drafts).toEqual([]);
  });

  test("copies to the clipboard instead of using a composer when none was open at the start", async () => {
    const { controller, mount, log, copied } = rig();
    await controller.start("background", null);
    mount(B);
    await controller.stop();
    await Bun.sleep(0);

    expect(log).toEqual([]);
    expect(copied).toEqual(["hello"]);
  });

  test("lets another composer send when the dictation began with no composer open", async () => {
    const { controller, mount } = rig();
    await controller.start("background", null);
    mount(B);

    expect(controller.requestSubmit(B)).toBe(false);
    expect(controller.getSnapshot().phase).toMatchObject({ kind: "recording", targetId: null });
  });
});

describe("the controller reports which composers are mounted", () => {
  test("changes the snapshot when a composer mounts or unmounts, so a live microphone is never hidden", () => {
    const { controller, mount } = rig();
    let notified = 0;
    controller.subscribe(() => void (notified += 1));

    const unmount = mount(A);
    expect(controller.getSnapshot().mounted).toEqual([A]);
    unmount();

    expect(controller.getSnapshot().mounted).toEqual([]);
    expect(notified).toBe(2);
  });
});

describe("notices belong to the dictation's composer", () => {
  test("a problem is owned only by the composer that dictated", () => {
    const error = { kind: "error", problem: {}, targetId: A } as never;
    expect(ownsVoicePhase(error, A)).toBe(true);
    expect(ownsVoicePhase(error, B)).toBe(false);
  });

  test("a dictation that began with no composer is owned by none", () => {
    const recording = { kind: "recording", targetId: null } as never;
    expect(ownsVoicePhase(recording, A)).toBe(false);
  });

  test("an idle phase is owned by none", () => {
    expect(ownsVoicePhase({ kind: "idle" }, A)).toBe(false);
  });
});

describe("switching microphones", () => {
  test("says so while the new microphone opens, and stops once it has", async () => {
    const { controller, mount, opened } = rigWithSwitch(() => new Promise<void>(() => undefined));
    mount(A);
    await controller.start("inline", A);
    expect(controller.getSnapshot().phase).toMatchObject({ kind: "recording", switching: false });

    controller.switchMicrophone();
    expect(controller.getSnapshot().phase).toMatchObject({ kind: "recording", switching: true });

    opened();
    expect(controller.getSnapshot().phase).toMatchObject({ kind: "recording", switching: false });
  });
});
