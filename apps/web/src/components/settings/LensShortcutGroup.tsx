import { DEFAULT_LENS_SHORTCUT } from "@scuttle/shared/lens";
import { type LensShortcutState, useLens } from "@/lens/LensProvider.tsx";
import { IS_MAC } from "@/speech/VoiceContext.tsx";
import { usePreferences, writePreference } from "./preferences.ts";
import { Kbd, SettingsGroup, SettingsRow, SwitchRow } from "./primitives.tsx";
import { ShortcutRecorder } from "./ShortcutRecorder.tsx";

const formatAccelerator = (accelerator: string): string =>
  accelerator
    .replaceAll("CommandOrControl", IS_MAC ? "⌘" : "Ctrl")
    .replaceAll("Control", IS_MAC ? "⌃" : "Ctrl")
    .replaceAll("Alt", IS_MAC ? "⌥" : "Alt")
    .replaceAll("Shift", IS_MAC ? "⇧" : "Shift");

const shortcutHint = (state: LensShortcutState): string => {
  switch (state.kind) {
    case "unsupported":
      return "Desktop app only; browser capture works while Scuttle is focused.";
    case "off":
      return "Capture shortcut is off.";
    case "registered":
      return `Active as ${formatAccelerator(state.accelerator)}.`;
    case "failed":
      return "Shortcut is in use by another app.";
  }
};

export function LensShortcutGroup() {
  const { lensEnabled, lensShortcutChord } = usePreferences();
  const { shortcutState } = useLens();

  return (
    <SettingsGroup title="Lens">
      <SwitchRow
        title="Enable Lens capture"
        description={shortcutHint(shortcutState)}
        checked={lensEnabled}
        onCheckedChange={(checked) => writePreference("lensEnabled", checked)}
      />
      <SettingsRow
        title="Capture shortcut"
        description="Capture the active window with one box-and-note overlay."
        control={
          <ShortcutRecorder
            label="Lens shortcut"
            value={lensShortcutChord}
            defaultValue={DEFAULT_LENS_SHORTCUT}
            onChange={(shortcutChord) => writePreference("lensShortcutChord", shortcutChord)}
          />
        }
      />
      <div className="flex items-center justify-between gap-4 px-4 py-2.5">
        <span className="text-body text-fg">Draw box &amp; type note</span>
        <Kbd>Drag</Kbd>
      </div>
      <div className="flex items-center justify-between gap-4 px-4 py-2.5">
        <span className="text-body text-fg">Send to open thread</span>
        <Kbd>Enter</Kbd>
      </div>
      <div className="flex items-center justify-between gap-4 px-4 py-2.5">
        <span className="text-body text-fg">Cancel</span>
        <Kbd>Esc</Kbd>
      </div>
    </SettingsGroup>
  );
}
