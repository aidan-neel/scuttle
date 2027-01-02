import { RuntimeMode } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { DitherBackdrop } from "@/components/backdrop/DitherBackdrop";
import { PATTERN_OPTIONS } from "@/components/backdrop/patterns";
import { useSoftwareRenderer } from "@/lib/renderMode";
import { ModelPicker } from "@/components/home/ModelPicker.tsx";
import { Button } from "@/components/ui/Button.tsx";
import type { PickerOption } from "@/components/ui/Picker.tsx";
import { SegmentedControl, type SegmentOption } from "@/components/ui/SegmentedControl.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { usePrefersReducedMotion } from "@/lib/dither";
import { RUNTIME_MODE_LABELS } from "@/lib/format.ts";
import { applyTheme, THEMES, type ThemeDefinition } from "@/lib/themes.ts";
import {
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
} from "@/lib/turnNotifications.ts";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { composerShortcutRows } from "@/lib/composerShortcutList.ts";
import { appMenuShortcutRows, globalShortcutRows } from "@/lib/globalShortcutList.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { IS_MAC } from "@/speech/VoiceContext.tsx";
import { ActiveTurnDispatchRow } from "./ActiveTurnDispatchRow.tsx";
import { AnchoredGroup } from "./AnchoredGroup.tsx";
import { DictationShortcutGroup } from "./DictationShortcutGroup.tsx";
import { FontSettingsGroup } from "./FontSettingsGroup.tsx";
import { LensShortcutGroup } from "./LensShortcutGroup.tsx";
import {
  type BackdropStyle,
  type EnterBehavior,
  readPreferences,
  usePreferences,
  writePreference,
} from "./preferences.ts";
import {
  Kbd,
  PickerRow,
  SettingsGroup,
  SettingsGroupHeading,
  SettingsRow,
  SwitchRow,
} from "./primitives.tsx";
import { settingsGroupAnchor } from "./sections.ts";

const BACKDROP_STYLE_OPTIONS: ReadonlyArray<SegmentOption<BackdropStyle>> = [
  { value: "dither", label: "Dither" },
  { value: "glyph", label: "Glyphs" },
];

const SEND_WITH_OPTIONS: ReadonlyArray<SegmentOption<EnterBehavior>> = [
  { value: "enter", label: "Enter" },
  { value: "mod-enter", label: IS_MAC ? "⌘ Enter" : "Ctrl Enter" },
];

const APPROVAL_OPTIONS: ReadonlyArray<PickerOption<RuntimeMode>> = RuntimeMode.literals.map(
  (mode) => ({ value: mode, label: RUNTIME_MODE_LABELS[mode] }),
);

const APPROVAL_HINTS: Record<RuntimeMode, string> = {
  "approval-required": "Agents ask before commands and edits.",
  "auto-accept-edits": "Edits run. Agents ask before commands.",
  auto: "Agents ask only when they flag a risk.",
  "full-access": "Agents run everything without asking.",
};

function DefaultModelRow() {
  const providers = useWorkspaceSelector((s) => s.providers);
  const defaultModelSelection = useWorkspaceSelector((s) => s.defaultModelSelection);
  const { setDefaultModelSelection } = useWorkspaceActions();
  return (
    <SettingsRow
      title="Default model"
      control={
        <ModelPicker
          providers={providers}
          selection={defaultModelSelection}
          onChange={setDefaultModelSelection}
          variant="field"
          side="bottom"
          align="end"
        />
      }
    />
  );
}

function NotificationsGroup() {
  const { notifyOnTurnComplete, notifyOnlyWhenUnfocused } = usePreferences();
  const [permission, setPermission] = useState(getBrowserNotificationPermission);

  const toggleDesktopNotify = async (checked: boolean) => {
    writePreference("notifyOnTurnComplete", checked);
    if (checked && permission === "default") {
      setPermission(await requestBrowserNotificationPermission());
    }
  };

  return (
    <SettingsGroup title="Notifications" anchor={settingsGroupAnchor("general", "notifications")}>
      <SettingsRow
        title="Desktop notifications"
        description={permission === "denied" ? "Blocked in browser settings." : undefined}
        control={
          <div className="flex items-center gap-2">
            {notifyOnTurnComplete && permission === "default" && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void requestBrowserNotificationPermission().then(setPermission)}
              >
                Allow
              </Button>
            )}
            <Switch
              checked={notifyOnTurnComplete}
              aria-label="Desktop notifications"
              onCheckedChange={(checked) => void toggleDesktopNotify(checked)}
            />
          </div>
        }
      />
      <SwitchRow
        title="Only while Scuttle is in the background"
        checked={notifyOnlyWhenUnfocused}
        onCheckedChange={(checked) => writePreference("notifyOnlyWhenUnfocused", checked)}
      />
    </SettingsGroup>
  );
}

export function GeneralSection() {
  const { enterBehavior, activeTurnDispatch, newThreadRuntimeMode } = usePreferences();
  return (
    <>
      <SettingsGroup title="Composer" anchor={settingsGroupAnchor("general", "composer")}>
        <SettingsRow
          title="Send with"
          control={
            <SegmentedControl
              label="Send with"
              size="lg"
              value={enterBehavior}
              options={SEND_WITH_OPTIONS}
              onValueChange={(value) => writePreference("enterBehavior", value)}
            />
          }
        />
        <ActiveTurnDispatchRow value={activeTurnDispatch} isMac={IS_MAC} />
      </SettingsGroup>
      <NotificationsGroup />
      <SettingsGroup title="New threads" anchor={settingsGroupAnchor("general", "new-threads")}>
        <DefaultModelRow />
        <PickerRow
          title="Approvals"
          hint={APPROVAL_HINTS[newThreadRuntimeMode]}
          value={newThreadRuntimeMode}
          options={APPROVAL_OPTIONS}
          onValueChange={(mode) => writePreference("newThreadRuntimeMode", mode)}
        />
      </SettingsGroup>
    </>
  );
}

function ThemePreview({
  swatch,
  active,
}: {
  readonly swatch: ThemeDefinition["swatch"];
  readonly active: boolean;
}) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "flex h-[4.875rem] w-full overflow-hidden rounded-card p-1 shadow-raised outline-2 outline-offset-2 transition-[outline-color] duration-(--dur-hover) ease-hover",
        active ? "outline-fg" : "outline-transparent group-hover:outline-edge-strong",
      )}
      style={{ backgroundColor: swatch.chrome }}
    >
      <div className="flex w-[28%] flex-col gap-1.25 pt-2 pl-1">
        <span className="h-[3px] w-3 rounded-full" style={{ backgroundColor: swatch.fg }} />
        {["w-5.5", "w-4.5", "w-5"].map((width) => (
          <span
            key={width}
            className={cn("h-[3px] rounded-full opacity-70", width)}
            style={{ backgroundColor: swatch.fgMuted }}
          />
        ))}
      </div>
      <div
        className="flex flex-1 flex-col rounded-row px-2 py-1.75"
        style={{ backgroundColor: swatch.canvas }}
      >
        <span
          className="h-2 w-7 self-end rounded-full"
          style={{ backgroundColor: swatch.primary }}
        />
        <span
          className="mt-1.75 h-[3px] w-4/5 rounded-full"
          style={{ backgroundColor: swatch.fg }}
        />
        <span
          className="mt-1.25 h-[3px] w-11/12 rounded-full opacity-70"
          style={{ backgroundColor: swatch.fgMuted }}
        />
        <span
          className="mt-auto h-3 w-full rounded-[4px] opacity-15"
          style={{ backgroundColor: swatch.fgMuted }}
        />
      </div>
    </div>
  );
}

function ThemeCard({
  theme,
  active,
  onSelect,
  onPreview,
}: {
  readonly theme: ThemeDefinition;
  readonly active: boolean;
  readonly onSelect: () => void;
  readonly onPreview: () => void;
}) {
  return (
    <button
      type="button"
      tabIndex={0}
      role="radio"
      aria-checked={active}
      onClick={onSelect}
      onMouseEnter={onPreview}
      onFocus={onPreview}
      className="group flex cursor-pointer flex-col items-center gap-2 text-center outline-none focus-visible:[&>div]:shadow-focus"
    >
      <ThemePreview swatch={theme.swatch} active={active} />
      <span
        className={cn(
          "truncate text-label transition-colors",
          active ? "text-fg" : "text-fg-secondary group-hover:text-fg",
        )}
      >
        {theme.name}
      </span>
    </button>
  );
}

export function AppearanceSection() {
  const { theme, ditherBackground, backdropStyle, ditherPattern } = usePreferences();
  const software = useSoftwareRenderer();
  const reducedMotion = usePrefersReducedMotion();

  useEffect(() => () => applyTheme(readPreferences().theme), []);

  return (
    <>
      <AnchoredGroup
        anchor={settingsGroupAnchor("appearance", "theme")}
        className="flex flex-col gap-3"
      >
        <SettingsGroupHeading title="Theme" />
        <div
          role="radiogroup"
          aria-label="Theme"
          onMouseLeave={() => applyTheme(theme)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) {
              applyTheme(theme);
            }
          }}
          className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3 md:grid-cols-5"
        >
          {THEMES.map((entry) => (
            <ThemeCard
              key={entry.id}
              theme={entry}
              active={entry.id === theme}
              onSelect={() => writePreference("theme", entry.id)}
              onPreview={() => applyTheme(entry.id)}
            />
          ))}
        </div>
      </AnchoredGroup>
      <FontSettingsGroup />
      <SettingsGroup title="Home" anchor={settingsGroupAnchor("appearance", "background")}>
        <SwitchRow
          title="Backdrop"
          checked={ditherBackground}
          onCheckedChange={(checked) => writePreference("ditherBackground", checked)}
        />
        <SettingsRow
          title="Backdrop style"
          disabled={!ditherBackground}
          control={
            <SegmentedControl
              label="Backdrop style"
              size="lg"
              value={backdropStyle}
              options={BACKDROP_STYLE_OPTIONS}
              disabled={!ditherBackground}
              onValueChange={(value) => writePreference("backdropStyle", value)}
            />
          }
        />
        {backdropStyle === "dither" && (
          <>
            <PickerRow
              title="Dither pattern"
              value={ditherPattern}
              options={PATTERN_OPTIONS}
              disabled={!ditherBackground}
              onValueChange={(value) => writePreference("ditherPattern", value)}
            />
            {ditherBackground && !software && (
              <div className="relative mx-4 mt-2 mb-3 h-32 overflow-hidden rounded-control bg-canvas shadow-raised">
                <DitherBackdrop preview />
              </div>
            )}
          </>
        )}
      </SettingsGroup>
      <SettingsGroup title="Motion" anchor={settingsGroupAnchor("appearance", "motion")}>
        <SettingsRow
          title="Reduce motion"
          control={
            <span className="text-body text-fg-muted">
              {reducedMotion ? "On (system)" : "Off (system)"}
            </span>
          }
        />
      </SettingsGroup>
    </>
  );
}

interface Shortcut {
  readonly action: string;
  readonly keys: ReadonlyArray<string>;
}

function ShortcutGroup({
  title,
  shortcuts,
}: {
  readonly title: string;
  readonly shortcuts: ReadonlyArray<Shortcut>;
}) {
  return (
    <SettingsGroup title={title}>
      {shortcuts.map((shortcut) => (
        <div
          key={shortcut.action}
          className="flex min-h-10 items-center justify-between gap-4 px-4 py-2"
        >
          <span className="text-body text-fg">{shortcut.action}</span>
          <span className="flex shrink-0 items-center gap-1">
            {shortcut.keys.map((key) => (
              <Kbd key={key}>{key}</Kbd>
            ))}
          </span>
        </div>
      ))}
    </SettingsGroup>
  );
}

export function ShortcutsSection() {
  const { enterBehavior, activeTurnDispatch } = usePreferences();
  const environment = { isMac: IS_MAC, isDesktop: getDesktopBridge() !== null };
  const menuRows = appMenuShortcutRows(environment);

  return (
    <>
      <ShortcutGroup title="Anywhere" shortcuts={globalShortcutRows(environment)} />
      {menuRows.length > 0 && <ShortcutGroup title="Window" shortcuts={menuRows} />}
      <ShortcutGroup
        title="Composer"
        shortcuts={composerShortcutRows({ isMac: IS_MAC, enterBehavior, activeTurnDispatch })}
      />
      <DictationShortcutGroup />
      <LensShortcutGroup />
      <ShortcutGroup
        title="Reasoning effort"
        shortcuts={[
          { action: "Lower or raise effort", keys: ["←", "→"] },
          { action: "Lowest or highest effort", keys: ["Home", "End"] },
        ]}
      />
      <ShortcutGroup
        title="Settings"
        shortcuts={[
          { action: "Open the first matching section", keys: ["Enter"] },
          { action: "Clear the search", keys: ["Esc"] },
        ]}
      />
    </>
  );
}
