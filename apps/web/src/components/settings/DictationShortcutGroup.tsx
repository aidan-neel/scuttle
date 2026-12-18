import { DEFAULT_SPEECH_SETTINGS } from "@scuttle/contracts";
import { Link } from "@tanstack/react-router";
import { useEffect } from "react";
import { useVoice } from "@/speech/VoiceContext.tsx";
import { Kbd, SettingsGroup } from "./primitives.tsx";
import { ShortcutRecorder } from "./ShortcutRecorder.tsx";

export function DictationShortcutGroup() {
  const voice = useVoice();
  const voiceController = voice?.controller ?? null;
  useEffect(() => {
    if (voiceController !== null) void voiceController.refresh().catch(() => undefined);
  }, [voiceController]);
  if (voice === null) return null;
  const { controller, snapshot } = voice;
  if (snapshot.status !== null && !snapshot.status.supported) return null;
  return (
    <SettingsGroup
      title="Dictation"
      action={
        <Link
          tabIndex={0}
          to="/settings/$section"
          params={{ section: "voice" }}
          className="rounded-chip px-1 text-label text-fg-muted outline-none hover:text-fg focus-visible:shadow-focus"
        >
          Voice settings
        </Link>
      }
    >
      <div className="flex items-center justify-between gap-4 px-4 py-2">
        <span className="text-body text-fg">Start or stop dictation</span>
        <ShortcutRecorder
          label="Dictation shortcut"
          value={snapshot.settings.shortcutChord}
          defaultValue={DEFAULT_SPEECH_SETTINGS.shortcutChord}
          onChange={(shortcutChord) =>
            void controller.updateSettings({ shortcutChord }).catch(() => undefined)
          }
        />
      </div>
      <div className="flex items-center justify-between gap-4 px-4 py-2.5">
        <span className="text-body text-fg">Cancel dictation</span>
        <Kbd>Esc</Kbd>
      </div>
    </SettingsGroup>
  );
}
