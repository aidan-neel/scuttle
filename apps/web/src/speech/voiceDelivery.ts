import type { VoiceHudState } from "@scuttle/contracts";
import {
  copiedNotice,
  type CopyReason,
  draftSavedNotice,
  promoteSpokenSkill,
  shouldAutoSubmitAfterDictation,
  type VoiceOrigin,
} from "./voiceModel.ts";
import type { VoiceNotice, VoiceSnapshot, VoiceTarget, VoiceWorkspace } from "./voiceSnapshot.ts";

const NOTICE_CLEAR_MS = 3_000;
const DRAFT_NOTICE_CLEAR_MS = 10_000;

export interface VoiceTranscript {
  readonly text: string;
  readonly origin: VoiceOrigin;
  readonly targetId: string | null;
  readonly submitRequested: boolean;
  readonly microphoneGone: boolean;
}

interface VoiceDeliveryInput {
  readonly mountedTarget: (targetId: string | null) => VoiceTarget | null;
  readonly saveDraft: (targetId: string, text: string) => boolean;
  readonly copyText: (text: string) => Promise<void>;
  readonly settings: () => VoiceSnapshot["settings"];
  readonly workspace: () => VoiceWorkspace;
  readonly showNotice: (notice: VoiceNotice, clearAfterMs: number) => void;
  readonly onInserted: (hud: VoiceHudState) => void;
}

/** Puts a transcript where the dictation started: its composer, its saved draft or the clipboard. */
export function createVoiceDelivery(input: VoiceDeliveryInput) {
  const copyTranscript = (text: string, reason: CopyReason) => {
    void input.copyText(text).then(
      () => input.showNotice(copiedNotice(reason, true), NOTICE_CLEAR_MS),
      () => input.showNotice(copiedNotice(reason, false), NOTICE_CLEAR_MS),
    );
  };

  return (transcript: VoiceTranscript) => {
    const { origin, targetId } = transcript;
    const settings = input.settings();
    const { skill, text } = promoteSpokenSkill(
      transcript.text,
      input.workspace().skills,
      settings.skillCommandsEnabled,
    );
    const heard = text.length > 0 || skill !== null;
    const submit = shouldAutoSubmitAfterDictation({
      submitRequested: transcript.submitRequested,
      origin,
      backgroundAutoSend: settings.backgroundAutoSend,
      microphoneGone: transcript.microphoneGone,
    });

    const target = input.mountedTarget(targetId);
    if (target !== null) {
      if (heard) {
        target.insert(text, skill);
        input.onInserted({
          phase: "inserted",
          ...(skill ? { skillLabel: skill.command } : {}),
        });
      }
      if (submit) target.submit();
      return;
    }

    if (!heard) return;
    if (targetId === null) {
      copyTranscript(transcript.text, { kind: "no-composer" });
    } else if (input.saveDraft(targetId, transcript.text.trim())) {
      input.showNotice(draftSavedNotice(targetId, submit), DRAFT_NOTICE_CLEAR_MS);
    } else {
      copyTranscript(transcript.text, { kind: "draft-unsaved", sent: submit });
    }
  };
}
