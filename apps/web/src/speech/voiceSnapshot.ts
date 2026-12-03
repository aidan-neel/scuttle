import type {
  ScuttleSkill,
  SpeechCustomWords,
  SpeechSettings,
  SpeechStatus,
} from "@scuttle/contracts";
import type { MicrophoneFallback } from "./microphoneModel.ts";
import type { VoicePhase } from "./voiceModel.ts";

export interface VoiceTarget {
  readonly id: string;
  readonly root: () => HTMLElement | null;
  readonly insert: (text: string, skill: ScuttleSkill | null) => void;
  readonly submit: () => void;
}

export type GlobalShortcutState =
  | { readonly kind: "unsupported" }
  | { readonly kind: "off" }
  | { readonly kind: "registered"; readonly accelerator: string }
  | { readonly kind: "failed"; readonly accelerator: string | null };

export interface VoiceNotice {
  readonly message: string;
  readonly draftId: string | null;
}

export interface VoiceSnapshot {
  readonly phase: VoicePhase;
  readonly status: SpeechStatus | null;
  readonly settings: SpeechSettings;
  readonly projectId: string | null;
  readonly projectWords: SpeechCustomWords;
  readonly setupOpen: boolean;
  readonly notice: VoiceNotice | null;
  readonly mounted: ReadonlyArray<string>;
  readonly fallback: MicrophoneFallback | null;
  readonly outcome: VoiceOutcome | null;
  readonly globalShortcut: GlobalShortcutState;
}

export type VoiceOutcome = "inserted" | "canceled";

export interface VoiceWorkspace {
  readonly skills: ReadonlyArray<ScuttleSkill>;
  readonly projectName: string | null;
}
