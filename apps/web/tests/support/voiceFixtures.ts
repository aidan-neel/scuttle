import { DEFAULT_SPEECH_SETTINGS, type SpeechStatus } from "@scuttle/contracts";
import { createVoiceController } from "@/speech/voiceController.ts";
import type { VoiceSpeechApi } from "@/speech/voicePreferences.ts";

type VoiceControllerDeps = Parameters<typeof createVoiceController>[0];

export const READY_SPEECH_STATUS: Extract<SpeechStatus, { supported: true }> = {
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

export const fakeSpeechApi = (overrides: Partial<VoiceSpeechApi> = {}): VoiceSpeechApi => ({
  getStatus: async () => READY_SPEECH_STATUS,
  getSettings: async () => DEFAULT_SPEECH_SETTINGS,
  prepare: async () => undefined,
  updateSettings: async () => DEFAULT_SPEECH_SETTINGS,
  getProjectDictionary: async (projectId) => ({ projectId, words: [] }),
  updateProjectDictionary: async (projectId, words) => ({ projectId, words }),
  ...overrides,
});

export const createTestVoiceController = (overrides: Partial<VoiceControllerDeps>) =>
  createVoiceController({
    hasFocus: () => true,
    setHud: () => undefined,
    copyText: async () => undefined,
    saveDraft: () => true,
    selectedMicrophone: () => ({ kind: "default", id: "default", label: null }),
    refreshMicrophones: async () => undefined,
    ...overrides,
  });
