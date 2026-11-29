import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const SpeechModelId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160));
export type SpeechModelId = typeof SpeechModelId.Type;

export const SpeechLanguage = Schema.String.check(Schema.isMinLength(2), Schema.isMaxLength(16));
export type SpeechLanguage = typeof SpeechLanguage.Type;

export const SpeechAcceleration = Schema.Union([
  Schema.Literal("auto"),
  Schema.Literal("cpu"),
  Schema.String.check(Schema.isPattern(/^gpu:.+/), Schema.isMaxLength(500)),
]);
export type SpeechAcceleration = typeof SpeechAcceleration.Type;

export const SpeechModelUnloadTimeout = Schema.Literals([
  "never",
  "immediately",
  "min_2",
  "min_5",
  "min_10",
  "min_15",
  "hour_1",
]);
export type SpeechModelUnloadTimeout = typeof SpeechModelUnloadTimeout.Type;

export const SpeechShortcutMode = Schema.Literals(["auto", "hold", "toggle"]);
export type SpeechShortcutMode = typeof SpeechShortcutMode.Type;

export const SpeechBenchmarkTier = Schema.Literals(["cpu", "accelerated"]);
export type SpeechBenchmarkTier = typeof SpeechBenchmarkTier.Type;

export const SpeechModelState = Schema.Literals([
  "downloadable",
  "downloading",
  "verifying",
  "installed",
]);
export type SpeechModelState = typeof SpeechModelState.Type;

export const SpeechCustomWord = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(50));

export const SpeechCustomWordEntry = Schema.Struct({
  term: SpeechCustomWord,
  aliases: Schema.Array(SpeechCustomWord).check(Schema.isMaxLength(8)),
});
export type SpeechCustomWordEntry = typeof SpeechCustomWordEntry.Type;

export const SpeechCustomWords = Schema.Array(SpeechCustomWordEntry).check(
  Schema.isMaxLength(100),
  Schema.makeFilter((entries) => {
    const spellings = entries.flatMap(({ term, aliases }) => [term, ...aliases]);
    const keys = spellings.map((spelling) => spelling.trim().normalize("NFC").toLocaleLowerCase());
    return keys.every(Boolean) && new Set(keys).size === keys.length
      ? true
      : "Dictionary terms and aliases must be unique and non-empty.";
  }),
);
export type SpeechCustomWords = typeof SpeechCustomWords.Type;

export const SpeechGpuDevice = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
});
export type SpeechGpuDevice = typeof SpeechGpuDevice.Type;

export const SpeechBenchmarkAccuracy = Schema.Record(
  Schema.String,
  Schema.Struct({
    grade: Schema.String,
    errorPercent: Schema.Finite,
  }),
);

export const SpeechBenchmark = Schema.Struct({
  accuracy: SpeechBenchmarkAccuracy,
  secondsPer30s: Schema.Struct({
    cpu: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
    accelerated: Schema.NullOr(Schema.Finite),
  }),
});
export type SpeechBenchmark = typeof SpeechBenchmark.Type;

export const SpeechModelInfo = Schema.Struct({
  id: SpeechModelId,
  name: Schema.String,
  description: Schema.String,
  size: Schema.Finite,
  languages: Schema.Array(Schema.String),
  benchmark: Schema.optionalKey(SpeechBenchmark),
  recommended: Schema.Boolean,
  supportsStreaming: Schema.Boolean,
  supportsLanguageDetection: Schema.Boolean,
  supportsTranslation: Schema.Boolean,
  active: Schema.Boolean,
  state: SpeechModelState,
  downloaded: Schema.optionalKey(Schema.Finite),
  linkedFrom: Schema.optionalKey(Schema.String),
});
export type SpeechModelInfo = typeof SpeechModelInfo.Type;

export const SpeechModelsResponse = Schema.Struct({
  models: Schema.Array(SpeechModelInfo),
});
export type SpeechModelsResponse = typeof SpeechModelsResponse.Type;

export const SpeechModelDownloadResponse = Schema.Struct({
  models: Schema.Array(SpeechModelInfo),
  cancelled: Schema.Boolean,
});
export type SpeechModelDownloadResponse = typeof SpeechModelDownloadResponse.Type;

export const SpeechState = Schema.Literals(["missing-model", "ready", "transcribing"]);
export type SpeechState = typeof SpeechState.Type;

export const SpeechStatus = Schema.Union([
  Schema.Struct({
    supported: Schema.Literal(false),
    reason: Schema.String,
  }),
  Schema.Struct({
    supported: Schema.Literal(true),
    state: SpeechState,
    modelId: SpeechModelId,
    model: Schema.String,
    size: Schema.Finite,
    supportsStreaming: Schema.Boolean,
    supportsBufferedStreaming: Schema.Boolean,
    supportsModelLinking: Schema.Boolean,
    supportsTranslation: Schema.Boolean,
    languages: Schema.Array(Schema.String),
    supportsLanguageDetection: Schema.Boolean,
    acceleration: SpeechAcceleration,
    benchmarkTier: SpeechBenchmarkTier,
    modelUnloadTimeout: SpeechModelUnloadTimeout,
    gpuDevices: Schema.Array(SpeechGpuDevice),
  }),
]);
export type SpeechStatus = typeof SpeechStatus.Type;

export const SpeechSettings = Schema.Struct({
  modelId: SpeechModelId,
  acceleration: SpeechAcceleration,
  modelUnloadTimeout: SpeechModelUnloadTimeout,
  language: SpeechLanguage,
  translateToEnglish: Schema.Boolean,
  silenceFiltering: Schema.Boolean,
  removeFillerWords: Schema.Boolean,
  streamingEnabled: Schema.Boolean,
  customWords: SpeechCustomWords,
  shortcutChord: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)),
  shortcutMode: SpeechShortcutMode,
  globalHotkeyEnabled: Schema.Boolean,
  backgroundHudEnabled: Schema.Boolean,
  soundCuesEnabled: Schema.Boolean,
  backgroundAutoSend: Schema.Boolean,
  skillCommandsEnabled: Schema.Boolean,
  microphoneId: Schema.String.check(Schema.isMaxLength(256)),
});
export type SpeechSettings = typeof SpeechSettings.Type;

export const DEFAULT_SPEECH_MODEL_ID = "handy-computer/parakeet-unified-en-0.6b-gguf";

export const DEFAULT_SPEECH_SETTINGS: SpeechSettings = {
  modelId: DEFAULT_SPEECH_MODEL_ID,
  acceleration: "auto",
  modelUnloadTimeout: "min_15",
  language: "auto",
  translateToEnglish: false,
  silenceFiltering: true,
  removeFillerWords: true,
  streamingEnabled: true,
  customWords: [],
  shortcutChord: "mod+shift+d",
  shortcutMode: "auto",
  globalHotkeyEnabled: true,
  backgroundHudEnabled: true,
  soundCuesEnabled: true,
  backgroundAutoSend: false,
  skillCommandsEnabled: true,
  microphoneId: "default",
};

export const SpeechSettingsPatch = Schema.Struct({
  modelId: Schema.optionalKey(SpeechModelId),
  acceleration: Schema.optionalKey(SpeechAcceleration),
  modelUnloadTimeout: Schema.optionalKey(SpeechModelUnloadTimeout),
  language: Schema.optionalKey(SpeechLanguage),
  translateToEnglish: Schema.optionalKey(Schema.Boolean),
  silenceFiltering: Schema.optionalKey(Schema.Boolean),
  removeFillerWords: Schema.optionalKey(Schema.Boolean),
  streamingEnabled: Schema.optionalKey(Schema.Boolean),
  customWords: Schema.optionalKey(SpeechCustomWords),
  shortcutChord: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64)),
  ),
  shortcutMode: Schema.optionalKey(SpeechShortcutMode),
  globalHotkeyEnabled: Schema.optionalKey(Schema.Boolean),
  backgroundHudEnabled: Schema.optionalKey(Schema.Boolean),
  soundCuesEnabled: Schema.optionalKey(Schema.Boolean),
  backgroundAutoSend: Schema.optionalKey(Schema.Boolean),
  skillCommandsEnabled: Schema.optionalKey(Schema.Boolean),
  microphoneId: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
});
export type SpeechSettingsPatch = typeof SpeechSettingsPatch.Type;

export const SpeechProjectDictionary = Schema.Struct({
  projectId: Schema.String,
  words: SpeechCustomWords,
});
export type SpeechProjectDictionary = typeof SpeechProjectDictionary.Type;

export const UpdateProjectDictionaryInput = Schema.Struct({
  words: SpeechCustomWords,
});
export type UpdateProjectDictionaryInput = typeof UpdateProjectDictionaryInput.Type;

export const SpeechModelRequest = Schema.Struct({
  modelId: SpeechModelId,
});
export type SpeechModelRequest = typeof SpeechModelRequest.Type;

export const SpeechModelLinkRequest = Schema.Struct({
  path: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)),
});
export type SpeechModelLinkRequest = typeof SpeechModelLinkRequest.Type;

export const SpeechTranscriptionOptions = Schema.Struct({
  speechLanguage: SpeechLanguage,
  speechTranslateToEnglish: Schema.Boolean,
  speechCustomWords: SpeechCustomWords,
  speechHints: Schema.optionalKey(Schema.Array(SpeechCustomWord).check(Schema.isMaxLength(32))),
  speechRemoveFillerWords: Schema.Boolean,
  speechSilenceFiltering: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
});
export type SpeechTranscriptionOptions = typeof SpeechTranscriptionOptions.Type;

export const DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS: SpeechTranscriptionOptions = {
  speechLanguage: "auto",
  speechTranslateToEnglish: false,
  speechCustomWords: [],
  speechRemoveFillerWords: true,
  speechSilenceFiltering: true,
};

export const SPEECH_MAX_OPTIONS_BYTES = 128_000;
export const SPEECH_STREAM_PATH = "/ws/voice";
export const SPEECH_SAMPLE_RATE = 16_000;
export const SPEECH_STREAM_MAX_CHUNK_BYTES = SPEECH_SAMPLE_RATE * 4;
export const SPEECH_STREAM_MAX_QUEUED_BYTES = SPEECH_SAMPLE_RATE * 4 * 5 * 60;

export const SpeechStreamCommand = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("start"),
    options: SpeechTranscriptionOptions,
  }),
  Schema.Struct({
    type: Schema.Literal("finish"),
  }),
]);
export type SpeechStreamCommand = typeof SpeechStreamCommand.Type;

export const SpeechStreamText = Schema.Struct({
  committed: Schema.String,
  tentative: Schema.String,
});
export type SpeechStreamText = typeof SpeechStreamText.Type;

export const SpeechStreamEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("ready") }),
  Schema.Struct({
    type: Schema.Literal("update"),
    revision: Schema.Int,
    text: Schema.NullOr(SpeechStreamText),
  }),
  Schema.Struct({ type: Schema.Literal("finished"), text: Schema.String }),
  Schema.Struct({ type: Schema.Literal("error"), message: Schema.String }),
]);
export type SpeechStreamEvent = typeof SpeechStreamEvent.Type;

export const SpeechTranscriptionResult = Schema.Struct({
  text: Schema.String,
});
export type SpeechTranscriptionResult = typeof SpeechTranscriptionResult.Type;

export const VoiceHudPhase = Schema.Literals([
  "idle",
  "preparing",
  "recording",
  "transcribing",
  "inserted",
  "error",
]);
export type VoiceHudPhase = typeof VoiceHudPhase.Type;

export interface VoiceHudState {
  readonly phase: VoiceHudPhase;
  readonly level?: number;
  readonly elapsedMs?: number;
  readonly preview?: string;
  readonly detail?: string;
  readonly skillLabel?: string;
}

export interface DesktopVoiceHotkeyEvent {
  readonly kind: "trigger";
  readonly focused: boolean;
}

export interface DesktopVoiceShortcutResult {
  readonly registered: boolean;
  readonly accelerator: string | null;
}
