import { describe, expect, test } from "bun:test";
import { DEFAULT_SPEECH_SETTINGS, type SpeechStatus } from "@scuttle/contracts";
import {
  BRIDGE_DEDUPE_MS,
  buildTranscriptionOptions,
  EMPTY_LIVE,
  formatElapsed,
  HOLD_THRESHOLD_MS,
  hudState,
  isChordRelease,
  joinDictation,
  LEVEL_HISTORY,
  problem,
  pushLevel,
  shortcutDownDecision,
  shortcutUpDecision,
  shouldAutoSubmitAfterDictation,
  shouldHandleBridgeTrigger,
} from "@/speech/voiceModel.ts";

const STATUS: Extract<SpeechStatus, { supported: true }> = {
  supported: true,
  state: "ready",
  modelId: "m",
  model: "Model",
  size: 1,
  supportsStreaming: true,
  supportsBufferedStreaming: true,
  supportsModelLinking: false,
  supportsTranslation: false,
  languages: ["en", "de"],
  supportsLanguageDetection: true,
  acceleration: "auto",
  benchmarkTier: "cpu",
  modelUnloadTimeout: "min_15",
  gpuDevices: [],
};

describe("shortcut decisions", () => {
  test("toggle mode starts on the first press and stops on the second, ignoring release", () => {
    expect(shortcutDownDecision("toggle", false)).toBe("start");
    expect(shortcutUpDecision("toggle", { pressedAt: 0, started: true }, 5_000)).toBe("none");
    expect(shortcutDownDecision("toggle", true)).toBe("stop");
  });

  test("hold mode records only while the chord is held", () => {
    expect(shortcutDownDecision("hold", false)).toBe("start");
    expect(shortcutDownDecision("hold", true)).toBe("none");
    expect(shortcutUpDecision("hold", { pressedAt: 0, started: true }, 50)).toBe("stop");
  });

  test("auto mode treats a quick tap as toggle and a long press as push-to-talk", () => {
    const press = { pressedAt: 1_000, started: true };
    expect(shortcutUpDecision("auto", press, 1_000 + HOLD_THRESHOLD_MS - 1)).toBe("none");
    expect(shortcutUpDecision("auto", press, 1_000 + HOLD_THRESHOLD_MS)).toBe("stop");
    expect(shortcutDownDecision("auto", true)).toBe("stop");
  });

  test("releasing a press that stopped dictation does nothing", () => {
    expect(shortcutUpDecision("auto", { pressedAt: 0, started: false }, 9_999)).toBe("none");
    expect(shortcutUpDecision("hold", null, 9_999)).toBe("none");
  });

  test("releasing the chord key or one of its modifiers ends a hold", () => {
    expect(isChordRelease({ key: "d", code: "KeyD" }, "mod+shift+d", false)).toBe(true);
    expect(isChordRelease({ key: "Shift" }, "mod+shift+d", false)).toBe(true);
    expect(isChordRelease({ key: "Control" }, "mod+shift+d", false)).toBe(true);
    expect(isChordRelease({ key: "Meta" }, "mod+shift+d", true)).toBe(true);
    expect(isChordRelease({ key: "Alt" }, "mod+shift+d", false)).toBe(false);
    expect(isChordRelease({ key: "x", code: "KeyX" }, "mod+shift+d", false)).toBe(false);
  });

  test("a focused desktop hotkey right after an in-app keypress is a duplicate", () => {
    expect(shouldHandleBridgeTrigger({ focused: true, now: 100, lastKeyTriggerAt: 40 })).toBe(
      false,
    );
    expect(
      shouldHandleBridgeTrigger({
        focused: true,
        now: 40 + BRIDGE_DEDUPE_MS + 1,
        lastKeyTriggerAt: 40,
      }),
    ).toBe(true);
    expect(shouldHandleBridgeTrigger({ focused: false, now: 100, lastKeyTriggerAt: 90 })).toBe(
      true,
    );
    expect(shouldHandleBridgeTrigger({ focused: true, now: 100, lastKeyTriggerAt: null })).toBe(
      true,
    );
  });
});

describe("buildTranscriptionOptions", () => {
  test("merges project and personal words, adds hints, and respects model capabilities", () => {
    const options = buildTranscriptionOptions({
      settings: {
        ...DEFAULT_SPEECH_SETTINGS,
        language: "de",
        translateToEnglish: true,
        customWords: [{ term: "Scuttle", aliases: ["skuttle"] }],
      },
      status: STATUS,
      projectWords: [{ term: "T3 Code", aliases: ["TJ Joat"] }],
      hints: ["scuttle", "go", "design"],
    });
    expect(options).toEqual({
      speechLanguage: "de",
      speechTranslateToEnglish: false,
      speechCustomWords: [
        { term: "T3 Code", aliases: ["TJ Joat"] },
        { term: "Scuttle", aliases: ["skuttle"] },
      ],
      speechHints: ["go", "design"],
      speechRemoveFillerWords: true,
      speechSilenceFiltering: true,
    });
  });
});

describe("live state helpers", () => {
  test("keeps a bounded level history for the waveform", () => {
    let live = EMPTY_LIVE;
    for (let i = 0; i < LEVEL_HISTORY + 5; i += 1) live = pushLevel(live, i / 100, i * 10);
    expect(live.levels).toHaveLength(LEVEL_HISTORY);
    expect(live.level).toBe((LEVEL_HISTORY + 4) / 100);
  });

  test("maps phases to HUD states with level, preview, and error detail", () => {
    const live = { ...EMPTY_LIVE, level: 0.4, elapsedMs: 1_200, preview: "hello" };
    expect(
      hudState(
        {
          kind: "recording",
          origin: "background",
          targetId: null,
          microphone: null,
          switching: false,
        },
        live,
      ),
    ).toEqual({
      phase: "recording",
      level: 0.4,
      elapsedMs: 1_200,
      preview: "hello",
    });
    expect(
      hudState({ kind: "error", problem: problem("No mic", "Connect one."), targetId: null }, live),
    ).toEqual({
      phase: "error",
      detail: "No mic",
    });
  });

  test("joins dictation to existing text with exactly one space", () => {
    expect(joinDictation("", "hi")).toBe("hi");
    expect(joinDictation("fix ", "it")).toBe("it");
    expect(joinDictation("fix", "it")).toBe(" it");
    expect(joinDictation("fix", "")).toBe("");
  });

  test("formats elapsed time as minutes and seconds", () => {
    expect(formatElapsed(0)).toBe("0:00");
    expect(formatElapsed(65_400)).toBe("1:05");
  });

  test("never auto-sends by default and only auto-sends in background when enabled", () => {
    expect(DEFAULT_SPEECH_SETTINGS.backgroundAutoSend).toBe(false);
    expect(
      shouldAutoSubmitAfterDictation({
        submitRequested: false,
        origin: "inline",
        backgroundAutoSend: false,
        microphoneGone: false,
      }),
    ).toBe(false);
    expect(
      shouldAutoSubmitAfterDictation({
        submitRequested: false,
        origin: "background",
        backgroundAutoSend: false,
        microphoneGone: false,
      }),
    ).toBe(false);
    expect(
      shouldAutoSubmitAfterDictation({
        submitRequested: false,
        origin: "inline",
        backgroundAutoSend: true,
        microphoneGone: false,
      }),
    ).toBe(false);
    expect(
      shouldAutoSubmitAfterDictation({
        submitRequested: false,
        origin: "background",
        backgroundAutoSend: true,
        microphoneGone: false,
      }),
    ).toBe(true);
    expect(
      shouldAutoSubmitAfterDictation({
        submitRequested: true,
        origin: "inline",
        backgroundAutoSend: false,
        microphoneGone: false,
      }),
    ).toBe(true);
  });

  test("never sends a draft cut off by a lost microphone, whoever asked for it", () => {
    for (const origin of ["inline", "background"] as const) {
      expect(
        shouldAutoSubmitAfterDictation({
          submitRequested: true,
          origin,
          backgroundAutoSend: true,
          microphoneGone: true,
        }),
      ).toBe(false);
    }
  });
});
