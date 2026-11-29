import {
  Globe as GlobeIcon,
  Bug as BugIcon,
  Monitor as MonitorIcon,
  Tv as TvIcon,
  Moon as MoonIcon,
  Refresh as RefreshIcon,
  Mobile as MobileIcon,
  Sun as SunIcon,
  Tablet as TabletIcon,
} from "@mynaui/icons-react";
import type { UiIcon } from "@/components/ui/Icon.tsx";
import type { ScuttlePlatformApi } from "@scuttle/client-runtime";
import type { PreviewColorScheme, PreviewTab } from "@scuttle/contracts";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Picker } from "@/components/ui/Picker.tsx";
import { cn } from "@/lib/utils";
import {
  COLOR_SCHEME_LABELS,
  displayPreviewAddress,
  formatErrorCount,
  nextColorScheme,
  parsePreviewTarget,
  type PresetOption,
  type PreviewTarget,
  presetPickerState,
  previewErrorCount,
} from "./previewModel.ts";

export const FIELD_CLASS =
  "rounded-control bg-chrome shadow-raised focus-within:shadow-[var(--shadow-focus),var(--shadow-raised)]";

const SCHEME_ICON: Record<PreviewColorScheme, UiIcon> = {
  system: MonitorIcon,
  light: SunIcon,
  dark: MoonIcon,
};

const presetIcon = (value: PresetOption["value"]): UiIcon => {
  if (value === "desktop") return MonitorIcon;
  if (value === "laptop") return TvIcon;
  if (value === "ipad-air") return TabletIcon;
  if (value === "custom") return GlobeIcon;
  return MobileIcon;
};

export type PreviewCommand = (
  fallback: string,
  run: (api: ScuttlePlatformApi) => Promise<unknown>,
) => void;

interface PreviewToolbarProps {
  readonly tab: PreviewTab;
  readonly onReload: () => void;
  readonly onInvalidAddress: () => void;
  readonly command: PreviewCommand;
  readonly diagnosticsOpen: boolean;
  readonly onToggleDiagnostics: () => void;
}

export function PreviewToolbar({
  tab,
  onReload,
  onInvalidAddress,
  command,
  diagnosticsOpen,
  onToggleDiagnostics,
}: PreviewToolbarProps) {
  const preset = presetPickerState(tab);
  const nextScheme = nextColorScheme(tab.colorScheme);
  const errorCount = previewErrorCount(tab);

  return (
    <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-2 pb-1.5">
      <AddressBar
        key={`${tab.id}:${tab.url}`}
        tab={tab}
        onNavigate={(target: PreviewTarget) =>
          command("Couldn't open that address.", (client) =>
            client.navigatePreviewTab(tab.id, target),
          )
        }
        onReload={onReload}
        onInvalid={onInvalidAddress}
      />
      <Picker
        label="Viewport"
        variant="ghost"
        value={preset.value}
        options={preset.options.map((option) => ({
          ...option,
          icon: <Icon icon={presetIcon(option.value)} className="size-[0.9375rem] text-fg-muted" />,
        }))}
        onValueChange={(value) => {
          if (value === "custom") return;
          command("Couldn't resize the viewport.", (client) =>
            client.resizePreviewTab(tab.id, { preset: value }),
          );
        }}
        className="max-w-36"
      />
      <Button
        variant="ghost"
        size="icon"
        aria-label={`Appearance: ${COLOR_SCHEME_LABELS[tab.colorScheme]}. Switch to ${COLOR_SCHEME_LABELS[nextScheme]}`}
        title={`Appearance: ${COLOR_SCHEME_LABELS[tab.colorScheme]}`}
        onClick={() =>
          command("Couldn't change the appearance.", (client) =>
            client.setPreviewAppearance(tab.id, { colorScheme: nextScheme }),
          )
        }
      >
        <Icon icon={SCHEME_ICON[tab.colorScheme]} />
      </Button>
      <Button
        variant="ghost"
        size={errorCount > 0 ? "md" : "icon"}
        aria-pressed={diagnosticsOpen}
        aria-label={errorCount > 0 ? `Diagnostics, ${errorCount} errors` : "Diagnostics"}
        title="Console and network diagnostics"
        onClick={onToggleDiagnostics}
        className={cn(
          "aria-pressed:bg-(--wash-strong) aria-pressed:text-fg",
          errorCount > 0 && "gap-1 px-1.5",
        )}
      >
        <Icon icon={BugIcon} />
        {errorCount > 0 && (
          <span className="min-w-4 rounded-full bg-danger px-1 text-[0.6875rem] leading-4 font-medium text-on-primary tabular-nums">
            {formatErrorCount(errorCount)}
          </span>
        )}
      </Button>
    </div>
  );
}

interface AddressBarProps {
  readonly tab: PreviewTab;
  readonly onNavigate: (target: PreviewTarget) => void;
  readonly onReload: () => void;
  readonly onInvalid: () => void;
}

function AddressBar({ tab, onNavigate, onReload, onInvalid }: AddressBarProps) {
  const initial = displayPreviewAddress(tab.url);
  const [draft, setDraft] = useState(initial);
  const [invalid, setInvalid] = useState(false);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const target = parsePreviewTarget(draft);
    setInvalid(target === null);
    if (target === null) onInvalid();
    else onNavigate(target);
  };

  return (
    <form
      onSubmit={submit}
      className={cn(
        "flex h-7 min-w-0 flex-1 items-center gap-1.5 pr-0.5 pl-2",
        FIELD_CLASS,
        invalid && "shadow-[inset_0_0_0_1px_var(--color-danger)]",
      )}
    >
      {tab.loading ? (
        <DotSpinner variant="loading" label="Page loading" className="size-[0.8125rem]" />
      ) : (
        <Icon icon={GlobeIcon} className="size-[0.8125rem] shrink-0 text-fg-faint" />
      )}
      <input
        aria-label="Preview address"
        aria-invalid={invalid}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          setDraft(initial);
          setInvalid(false);
        }}
        placeholder="localhost:5173"
        spellCheck={false}
        autoComplete="off"
        className="min-w-0 flex-1 bg-transparent font-mono text-label text-fg outline-none placeholder:text-fg-faint"
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="Reload page"
        title="Reload"
        onClick={onReload}
      >
        <Icon icon={RefreshIcon} />
      </Button>
    </form>
  );
}
