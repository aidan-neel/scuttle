import { VolumeHigh as VolumeHighIcon } from "@mynaui/icons-react";
import {
  DEFAULT_SPEECH_SETTINGS,
  type SpeechSettingsPatch,
  type SpeechShortcutMode,
} from "@scuttle/contracts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Picker, type PickerOption } from "@/components/ui/Picker.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { IS_MAC } from "@/speech/VoiceContext.tsx";
import type { GlobalShortcutState, VoiceSnapshot } from "@/speech/voiceController.ts";
import { playVoiceCue } from "@/speech/voiceSounds.ts";
import { SettingsGroup, SettingsRow } from "./primitives.tsx";
import { ShortcutRecorder } from "./ShortcutRecorder.tsx";

const MODE_OPTIONS: ReadonlyArray<PickerOption<SpeechShortcutMode>> = [
  { value: "auto", label: "Auto" },
  { value: "hold", label: "Hold" },
  { value: "toggle", label: "Toggle" },
];

const MODE_HINT: Partial<Record<SpeechShortcutMode, string>> = {
  auto: "Tap to toggle, or hold to talk.",
};

const hotkeyHint = (state: GlobalShortcutState): string | undefined => {
  const chord = (accelerator: string | null) =>
    accelerator?.replaceAll("CommandOrControl", IS_MAC ? "⌘" : "Ctrl") ?? "";
  switch (state.kind) {
    case "unsupported":
      return "Desktop app only.";
    case "off":
      return undefined;
    case "registered":
      return `Active as ${chord(state.accelerator)}.`;
    case "failed":
      return "Shortcut is in use by another app.";
  }
};

export function VoiceShortcutGroup({
  snapshot,
  patch,
}: {
  readonly snapshot: VoiceSnapshot;
  readonly patch: (patch: SpeechSettingsPatch) => void;
}) {
  const { settings, globalShortcut } = snapshot;
  const desktop = getDesktopBridge()?.setVoiceGlobalShortcut !== undefined;
  const exampleSkill = useWorkspaceSelector((state) => state.skills.find((skill) => !skill.hidden));
  const skillId = exampleSkill?.id ?? "go";
  const skillCommand = exampleSkill?.command ?? "/scuttle:go";

  return (
    <SettingsGroup title="Shortcut and background">
      <SettingsRow
        title="Dictation shortcut"
        description="Esc cancels."
        control={
          <ShortcutRecorder
            label="Dictation shortcut"
            value={settings.shortcutChord}
            defaultValue={DEFAULT_SPEECH_SETTINGS.shortcutChord}
            onChange={(shortcutChord) => patch({ shortcutChord })}
          />
        }
      />
      <SettingsRow
        title="Shortcut mode"
        description={MODE_HINT[settings.shortcutMode]}
        control={
          <Picker
            label="Shortcut mode"
            value={settings.shortcutMode}
            options={MODE_OPTIONS}
            onValueChange={(shortcutMode) => patch({ shortcutMode })}
          />
        }
      />
      <SettingsRow
        title="Background shortcut"
        description={
          settings.globalHotkeyEnabled || !desktop ? hotkeyHint(globalShortcut) : undefined
        }
        control={
          <Switch
            checked={desktop && settings.globalHotkeyEnabled}
            disabled={!desktop}
            aria-label="Background shortcut"
            onCheckedChange={(globalHotkeyEnabled) => patch({ globalHotkeyEnabled })}
          />
        }
      />
      <SettingsRow
        title="Floating indicator"
        control={
          <Switch
            checked={desktop && settings.backgroundHudEnabled}
            disabled={!desktop}
            aria-label="Floating indicator"
            onCheckedChange={(backgroundHudEnabled) => patch({ backgroundHudEnabled })}
          />
        }
      />
      <SettingsRow
        title="Auto-send after background dictation"
        control={
          <Switch
            checked={settings.backgroundAutoSend}
            aria-label="Auto-send after background dictation"
            onCheckedChange={(backgroundAutoSend) => patch({ backgroundAutoSend })}
          />
        }
      />
      <SettingsRow
        title="Sound cues"
        control={
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Preview sound cues"
              className="text-fg-muted hover:text-fg"
              onClick={() => {
                playVoiceCue("start");
                setTimeout(() => playVoiceCue("inserted"), 450);
              }}
            >
              <Icon icon={VolumeHighIcon} />
            </Button>
            <Switch
              checked={settings.soundCuesEnabled}
              aria-label="Sound cues"
              onCheckedChange={(soundCuesEnabled) => patch({ soundCuesEnabled })}
            />
          </div>
        }
      />
      <SettingsRow
        title="Spoken skill commands"
        description={`"slash ${skillId} …" → ${skillCommand}`}
        control={
          <Switch
            checked={settings.skillCommandsEnabled}
            aria-label="Spoken skill commands"
            onCheckedChange={(skillCommandsEnabled) => patch({ skillCommandsEnabled })}
          />
        }
      />
    </SettingsGroup>
  );
}
