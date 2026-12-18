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
      title="Typography"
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
      <div className="bg-fg/[0.015] px-4 py-3.5">
        <div className="font-display text-[1.125rem] leading-6 font-medium tracking-tight text-fg">
          The quick brown fox jumps over the lazy dog
        </div>
        <div className="mt-2 inline-flex items-center gap-2 rounded-chip bg-chrome/80 px-2.5 py-1 font-mono text-meta text-fg-secondary shadow-[inset_0_0_0_1px_var(--color-edge)]">
          <span>const scuttle = await run(&quot;0123456789 =&gt; !=&quot;);</span>
        </div>
      </div>

      <PickerRow
        title="UI font"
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
        title="Monospace font"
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
