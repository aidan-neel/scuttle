import { Check as CheckIcon } from "@mynaui/icons-react";
import { useEffect, useState } from "react";
import { DitherBackdrop } from "@/components/backdrop/DitherBackdrop";
import { PATTERN_OPTIONS } from "@/components/backdrop/patterns";
import { useSoftwareRenderer } from "@/lib/renderMode";
import { ModelPicker } from "@/components/home/ModelPicker.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import type { PickerOption } from "@/components/ui/Picker.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { usePrefersReducedMotion } from "@/lib/dither";
import { applyTheme, THEMES, type ThemeDefinition } from "@/lib/themes.ts";
import {
  getBrowserNotificationPermission,
  requestBrowserNotificationPermission,
} from "@/lib/turnNotifications.ts";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import { composerShortcutRows } from "@/lib/composerShortcutList.ts";
import { appMenuShortcutRows, globalShortcutRows } from "@/lib/globalShortcutList.ts";
import { formatShortcut } from "@/lib/shortcutLabels.ts";
import { cn } from "@/lib/utils";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { IS_MAC } from "@/speech/VoiceContext.tsx";
import { ActiveTurnDispatchRow } from "./ActiveTurnDispatchRow.tsx";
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
import { Kbd, PickerRow, SettingsGroup, SettingsRow, SwitchRow } from "./primitives.tsx";
import { settingsGroupAnchor } from "./sections.ts";

const BACKDROP_STYLE_OPTIONS: ReadonlyArray<PickerOption<BackdropStyle>> = [
  { value: "dither", label: "Dither" },
  { value: "glyph", label: "Glyph art" },
];

const ENTER_OPTIONS: ReadonlyArray<PickerOption<EnterBehavior>> = [
  { value: "enter", label: "Enter sends" },
  { value: "mod-enter", label: `${formatShortcut(IS_MAC, ["mod"], "Enter")} sends` },
];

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
        title="Only when away"
        checked={notifyOnlyWhenUnfocused}
        onCheckedChange={(checked) => writePreference("notifyOnlyWhenUnfocused", checked)}
      />
    </SettingsGroup>
  );
}

export function GeneralSection() {
  const { enterBehavior, activeTurnDispatch } = usePreferences();
  return (
    <>
      <SettingsGroup title="Composer" anchor={settingsGroupAnchor("general", "composer")}>
        <PickerRow
          title="Enter behavior"
          description={
            enterBehavior === "enter"
              ? `${formatShortcut(IS_MAC, ["shift"], "Enter")} for new line.`
              : "Enter for new line."
          }
          value={enterBehavior}
          options={ENTER_OPTIONS}
          onValueChange={(value) => writePreference("enterBehavior", value)}
        />
        <ActiveTurnDispatchRow value={activeTurnDispatch} isMac={IS_MAC} />
      </SettingsGroup>
      <NotificationsGroup />
      <SettingsGroup title="New threads" anchor={settingsGroupAnchor("general", "new-threads")}>
        <DefaultModelRow />
      </SettingsGroup>
    </>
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
  const { swatch } = theme;
  return (
    <button
      type="button"
      tabIndex={0}
      role="radio"
      aria-checked={active}
      onClick={onSelect}
      onMouseEnter={onPreview}
      onFocus={onPreview}
      className={cn(
        "group relative flex cursor-pointer flex-col gap-2 rounded-row p-2 text-left outline-none transition-[background-color,box-shadow] duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
        active
          ? "bg-fg/[0.05] shadow-[inset_0_0_0_1.5px_var(--color-primary)]"
          : "bg-transparent shadow-[inset_0_0_0_1px_var(--color-edge)] hover:bg-fg/[0.03] hover:shadow-[inset_0_0_0_1px_var(--color-edge-strong)]",
      )}
    >
      <div
        aria-hidden="true"
        className="flex h-16 w-full overflow-hidden rounded-chip border"
        style={{ backgroundColor: swatch.chrome, borderColor: swatch.line }}
      >
        <div className="flex w-[30%] flex-col gap-1.5 p-2">
          <span
            className="h-1.5 w-7 rounded-full opacity-80"
            style={{ backgroundColor: swatch.fg }}
          />
          <span
            className="mt-0.5 h-1 w-9 rounded-full opacity-35"
            style={{ backgroundColor: swatch.fgMuted }}
          />
          <span
            className="h-1 w-6 rounded-full opacity-25"
            style={{ backgroundColor: swatch.fgMuted }}
          />
        </div>
        <div
          className="my-1 mr-1 flex flex-1 flex-col justify-between rounded-[4px] border p-1.5"
          style={{
            backgroundColor: swatch.canvas,
            borderColor: swatch.canvasEdge,
          }}
        >
          <div className="space-y-1">
            <span
              className="block h-1.5 w-14 rounded-full opacity-80"
              style={{ backgroundColor: swatch.fg }}
            />
            <span
              className="block h-1 w-10 rounded-full opacity-35"
              style={{ backgroundColor: swatch.fgMuted }}
            />
          </div>
          <div
            className="flex items-center justify-between rounded-[4px] border px-1.5 py-1"
            style={{ backgroundColor: swatch.panel, borderColor: swatch.line }}
          >
            <span
              className="h-1 w-8 rounded-full opacity-35"
              style={{ backgroundColor: swatch.fgMuted }}
            />
            <span className="size-2.5 rounded-full" style={{ backgroundColor: swatch.primary }} />
          </div>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 px-0.5">
        <div className="min-w-0">
          <div className="truncate text-label font-medium text-fg">{theme.name}</div>
          <div className="text-pretty text-meta text-fg-muted">{theme.description}</div>
        </div>
        <span
          aria-hidden="true"
          className={cn(
            "grid size-4 shrink-0 place-items-center rounded-full transition-[opacity,transform] duration-150 ease-out-quint",
            active
              ? "scale-100 bg-primary text-on-primary opacity-100"
              : "scale-75 bg-fg/8 text-transparent opacity-0",
          )}
        >
          <Icon icon={CheckIcon} className="size-[0.6875rem]" />
        </span>
      </div>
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
      <SettingsGroup title="Theme" anchor={settingsGroupAnchor("appearance", "theme")}>
        <div
          role="radiogroup"
          aria-label="Theme"
          onMouseLeave={() => applyTheme(theme)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) {
              applyTheme(theme);
            }
          }}
          className="grid grid-cols-2 gap-2.5 p-3 sm:grid-cols-3"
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
      </SettingsGroup>
      <FontSettingsGroup />
      <SettingsGroup title="Background" anchor={settingsGroupAnchor("appearance", "background")}>
        <SwitchRow
          title="Home backdrop"
          description="Show a pattern behind the home screen. When off, dithered accents hold still."
          checked={ditherBackground}
          onCheckedChange={(checked) => writePreference("ditherBackground", checked)}
        />
        <PickerRow
          title="Backdrop style"
          description={
            backdropStyle === "dither"
              ? "Animated edges that fade toward the center."
              : "A different glyph-art scene on each visit."
          }
          value={backdropStyle}
          options={BACKDROP_STYLE_OPTIONS}
          disabled={!ditherBackground}
          onValueChange={(value) => writePreference("backdropStyle", value)}
        />
        {backdropStyle === "dither" && (
          <>
            <PickerRow
              title="Dither pattern"
              description={
                ditherPattern === "random"
                  ? "A different pattern on each visit to New thread."
                  : undefined
              }
              value={ditherPattern}
              options={PATTERN_OPTIONS}
              disabled={!ditherBackground}
              onValueChange={(value) => writePreference("ditherPattern", value)}
            />
            {ditherBackground && !software && (
              <div className="relative h-32 overflow-hidden bg-canvas">
                <DitherBackdrop preview />
              </div>
            )}
          </>
        )}
      </SettingsGroup>
      <SettingsGroup title="Motion" anchor={settingsGroupAnchor("appearance", "motion")}>
        <SettingsRow
          title="Reduced motion"
          control={
            <span className="text-label text-fg-secondary">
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
        <div key={shortcut.action} className="flex items-center justify-between gap-4 px-4 py-2.5">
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
