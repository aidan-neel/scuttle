import type {
  ScuttleSkill,
  SpeechCustomWords,
  SpeechSettings,
  SpeechShortcutMode,
  SpeechStatus,
  SpeechTranscriptionOptions,
  VoiceHudState,
} from "@scuttle/contracts";
import {
  type ChordKeyboardEvent,
  effectiveSpeechLanguage,
  matchesKeyChord,
  normalizeSpokenSkillCommand,
  parseKeyChord,
  resolveSpeechVocabulary,
} from "@scuttle/shared/speech";

export type VoiceOrigin = "inline" | "background";

export type VoiceErrorAction = "settings" | "setup" | null;

export type VoicePhase =
  | { readonly kind: "idle" }
  | { readonly kind: "preparing"; readonly origin: VoiceOrigin; readonly targetId: string | null }
  | {
      readonly kind: "recording";
      readonly origin: VoiceOrigin;
      readonly targetId: string | null;
      readonly startedAt: number;
    }
  | {
      readonly kind: "transcribing";
      readonly origin: VoiceOrigin;
      readonly targetId: string | null;
    }
  | {
      readonly kind: "error";
      readonly message: string;
      readonly action: VoiceErrorAction;
      readonly targetId: string | null;
    };

export type ActiveVoicePhase = Extract<
  VoicePhase,
  { kind: "preparing" | "recording" | "transcribing" }
>;

export const IDLE_PHASE: VoicePhase = { kind: "idle" };

export const isActivePhase = (phase: VoicePhase): phase is ActiveVoicePhase =>
  phase.kind === "preparing" || phase.kind === "recording" || phase.kind === "transcribing";

export const HOLD_THRESHOLD_MS = 350;
export const BRIDGE_DEDUPE_MS = 500;

export type ShortcutDecision = "start" | "stop" | "none";

export function shortcutDownDecision(mode: SpeechShortcutMode, active: boolean): ShortcutDecision {
  if (mode === "hold") return active ? "none" : "start";
  return active ? "stop" : "start";
}

export interface ShortcutPress {
  readonly pressedAt: number;
  readonly started: boolean;
}

export function shortcutUpDecision(
  mode: SpeechShortcutMode,
  press: ShortcutPress | null,
  now: number,
): ShortcutDecision {
  if (press === null || !press.started || mode === "toggle") return "none";
  if (mode === "hold") return "stop";
  return now - press.pressedAt >= HOLD_THRESHOLD_MS ? "stop" : "none";
}

const MODIFIER_FOR_KEY: Readonly<Record<string, "meta" | "ctrl" | "alt" | "shift">> = {
  Meta: "meta",
  Control: "ctrl",
  Alt: "alt",
  Shift: "shift",
};

export function isChordRelease(
  event: Pick<ChordKeyboardEvent, "key" | "code">,
  chord: string,
  isMac: boolean,
): boolean {
  const parsed = parseKeyChord(chord);
  if (!parsed) return false;
  const modifier = MODIFIER_FOR_KEY[event.key];
  if (modifier !== undefined) {
    if (modifier === "shift") return parsed.shift;
    if (modifier === "alt") return parsed.alt;
    if (modifier === "meta") return parsed.mod && isMac;
    return parsed.ctrl || (parsed.mod && !isMac);
  }
  return matchesKeyChord(
    {
      key: event.key,
      code: event.code,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
    },
    parsed.key,
    isMac,
  );
}

export function shouldHandleBridgeTrigger(input: {
  readonly focused: boolean;
  readonly now: number;
  readonly lastKeyTriggerAt: number | null;
}): boolean {
  if (!input.focused || input.lastKeyTriggerAt === null) return true;
  return input.now - input.lastKeyTriggerAt > BRIDGE_DEDUPE_MS;
}

export interface PromotedTranscript {
  readonly skill: ScuttleSkill | null;
  readonly text: string;
}

export function shouldAutoSubmitAfterDictation(input: {
  readonly submitRequested: boolean;
  readonly origin: VoiceOrigin;
  readonly backgroundAutoSend: boolean;
}): boolean {
  return input.submitRequested || (input.origin === "background" && input.backgroundAutoSend);
}

export function promoteSpokenSkill(
  transcript: string,
  skills: ReadonlyArray<ScuttleSkill>,
  enabled: boolean,
): PromotedTranscript {
  const text = transcript.trim();
  if (!enabled) return { skill: null, text };
  const match = normalizeSpokenSkillCommand(text, skills);
  return match === null ? { skill: null, text } : { skill: match.skill, text: match.remainder };
}

export function speechHints(
  skills: ReadonlyArray<ScuttleSkill>,
  projectName: string | null,
): ReadonlyArray<string> {
  const names = skills.filter((skill) => !skill.hidden).map((skill) => skill.name);
  return projectName === null ? names : [projectName, ...names];
}

type SupportedStatus = Extract<SpeechStatus, { supported: true }>;

export function buildTranscriptionOptions(input: {
  readonly settings: SpeechSettings;
  readonly status: SupportedStatus;
  readonly projectWords: SpeechCustomWords;
  readonly hints: ReadonlyArray<string>;
}): SpeechTranscriptionOptions {
  const { settings, status } = input;
  const vocabulary = resolveSpeechVocabulary({
    personal: settings.customWords,
    project: input.projectWords,
    hints: input.hints,
  });
  return {
    speechLanguage: effectiveSpeechLanguage(status, settings.language),
    speechTranslateToEnglish: settings.translateToEnglish && status.supportsTranslation,
    speechCustomWords: vocabulary.speechCustomWords,
    ...(vocabulary.speechHints.length > 0 ? { speechHints: vocabulary.speechHints } : {}),
    speechRemoveFillerWords: settings.removeFillerWords,
    speechSilenceFiltering: settings.silenceFiltering,
  };
}

export function joinDictation(before: string, text: string): string {
  if (text.length === 0) return "";
  return before.length === 0 || /\s$/.test(before) ? text : ` ${text}`;
}

export interface VoiceLive {
  readonly level: number;
  readonly levels: ReadonlyArray<number>;
  readonly elapsedMs: number;
  readonly preview: string;
}

export const EMPTY_LIVE: VoiceLive = { level: 0, levels: [], elapsedMs: 0, preview: "" };
export const LEVEL_HISTORY = 24;

export const pushLevel = (live: VoiceLive, level: number, elapsedMs: number): VoiceLive => ({
  ...live,
  level,
  elapsedMs,
  levels: [...live.levels.slice(-(LEVEL_HISTORY - 1)), level],
});

export function hudState(phase: VoicePhase, live: VoiceLive): VoiceHudState {
  switch (phase.kind) {
    case "idle":
      return { phase: "idle" };
    case "preparing":
      return { phase: "preparing" };
    case "recording":
      return {
        phase: "recording",
        level: live.level,
        elapsedMs: live.elapsedMs,
        ...(live.preview ? { preview: live.preview } : {}),
      };
    case "transcribing":
      return { phase: "transcribing", ...(live.preview ? { preview: live.preview } : {}) };
    case "error":
      return { phase: "error", detail: phase.message };
  }
}

export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}
