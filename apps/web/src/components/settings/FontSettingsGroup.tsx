import { useEffect } from "react";
import type { PickerOption } from "@/components/ui/Picker.tsx";
import {
  DEFAULT_DISPLAY_FONT,
  DEFAULT_MONO_FONT,
  DEFAULT_SANS_FONT,
  DISPLAY_FONTS,
  type DisplayFontId,
  ensureFontLoaded,
  MONO_FONTS,
  type MonoFontId,
  SANS_FONTS,
  type SansFontId,
} from "@/lib/fonts.ts";
import { Button } from "@/components/ui/Button.tsx";
import { usePreferences, writePreference } from "./preferences.ts";
import { PickerRow, SettingsGroup } from "./primitives.tsx";
import { settingsGroupAnchor } from "./sections.ts";

const SANS_OPTIONS: ReadonlyArray<PickerOption<SansFontId>> = SANS_FONTS.map((f) => ({
  value: f.id,
  label: f.label,
  fontFamily: f.stack,
}));

const DISPLAY_OPTIONS: ReadonlyArray<PickerOption<DisplayFontId>> = DISPLAY_FONTS.map((f) => ({
  value: f.id,
  label: f.label,
  fontFamily: f.id !== "same" ? f.stack : undefined,
}));

const MONO_OPTIONS: ReadonlyArray<PickerOption<MonoFontId>> = MONO_FONTS.map((f) => ({
  value: f.id,
  label: f.label,
  fontFamily: f.stack,
}));

export function FontSettingsGroup() {
  const { sansFont, displayFont, monoFont } = usePreferences();

  useEffect(() => {
    ensureFontLoaded(sansFont);
    ensureFontLoaded(displayFont);
    ensureFontLoaded(monoFont);
  }, [sansFont, displayFont, monoFont]);

  const hasCustomFonts =
    sansFont !== DEFAULT_SANS_FONT ||
    displayFont !== DEFAULT_DISPLAY_FONT ||
    monoFont !== DEFAULT_MONO_FONT;

  return (
    <SettingsGroup
      title="Type"
      anchor={settingsGroupAnchor("appearance", "typography")}
      action={
        hasCustomFonts ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              writePreference("sansFont", DEFAULT_SANS_FONT);
              writePreference("displayFont", DEFAULT_DISPLAY_FONT);
              writePreference("monoFont", DEFAULT_MONO_FONT);
            }}
          >
            Reset defaults
          </Button>
        ) : undefined
      }
    >
      <PickerRow
        title="Interface font"
        value={sansFont}
        options={SANS_OPTIONS}
        variant="field"
        popupClassName="max-h-72 overflow-y-auto"
        onOptionIntent={ensureFontLoaded}
        onValueChange={(value) => {
          ensureFontLoaded(value);
          writePreference("sansFont", value);
        }}
      />

      <PickerRow
        title="Display font"
        value={displayFont}
        options={DISPLAY_OPTIONS}
        variant="field"
        popupClassName="max-h-72 overflow-y-auto"
        onOptionIntent={ensureFontLoaded}
        onValueChange={(value) => {
          ensureFontLoaded(value);
          writePreference("displayFont", value);
        }}
      />

      <PickerRow
        title="Code font"
        value={monoFont}
        options={MONO_OPTIONS}
        variant="field"
        popupClassName="max-h-72 overflow-y-auto"
        onOptionIntent={ensureFontLoaded}
        onValueChange={(value) => {
          ensureFontLoaded(value);
          writePreference("monoFont", value);
        }}
      />
    </SettingsGroup>
  );
}
