import type { ComposerVoice } from "../../src/speech/useComposerVoice.ts";
import { createTestVoiceController, READY_SPEECH_STATUS } from "./voiceFixtures.ts";

/** An idle composer whose microphone is ready to dictate. */
export const composerVoiceFixture = (): ComposerVoice => {
  const controller = createTestVoiceController({});
  return {
    targetId: "composer",
    voice: {
      controller,
      snapshot: { ...controller.getSnapshot(), status: READY_SPEECH_STATUS },
    },
    focusEditor: () => undefined,
    mine: false,
    dictating: false,
    listening: false,
    interceptSubmit: () => false,
  };
};
