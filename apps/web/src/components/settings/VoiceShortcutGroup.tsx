import {
  DEFAULT_SPEECH_SETTINGS,
  type SpeechSettingsPatch,
  type SpeechShortcutMode,
} from "@scuttle/contracts";
import type { PickerOption } from "@/components/ui/Picker.tsx";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";
import { IS_MAC } from "@/speech/VoiceContext.tsx";
import type { GlobalShortcutState, VoiceSnapshot } from "@/speech/voiceSnapshot.ts";
import { PickerRow, SettingsGroup, SettingsRow, SwitchRow } from "./primitives.tsx";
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
      <PickerRow
        title="Shortcut mode"
        description={MODE_HINT[settings.shortcutMode]}
        value={settings.shortcutMode}
        options={MODE_OPTIONS}
        onValueChange={(shortcutMode) => patch({ shortcutMode })}
      />
      <SwitchRow
        title="Background shortcut"
        description={
          settings.globalHotkeyEnabled || !desktop ? hotkeyHint(globalShortcut) : undefined
        }
        checked={desktop && settings.globalHotkeyEnabled}
        disabled={!desktop}
        onCheckedChange={(globalHotkeyEnabled) => patch({ globalHotkeyEnabled })}
      />
      <SwitchRow
        title="Floating indicator"
        checked={desktop && settings.backgroundHudEnabled}
        disabled={!desktop}
        onCheckedChange={(backgroundHudEnabled) => patch({ backgroundHudEnabled })}
      />
      <SwitchRow
        title="Auto-send after background dictation"
        checked={settings.backgroundAutoSend}
        onCheckedChange={(backgroundAutoSend) => patch({ backgroundAutoSend })}
      />
      <SwitchRow
        title="Spoken skill commands"
        description={`"slash ${skillId} …" → ${skillCommand}`}
        checked={settings.skillCommandsEnabled}
        onCheckedChange={(skillCommandsEnabled) => patch({ skillCommandsEnabled })}
      />
    </SettingsGroup>
  );
}
