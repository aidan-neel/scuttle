import {
  ChevronLeft as ChevronLeftIcon,
  ChevronRight as ChevronRightIcon,
  Globe as GlobeIcon,
  Mobile as MobileIcon,
  Monitor as MonitorIcon,
  Moon as MoonIcon,
  Refresh as RefreshIcon,
  Sun as SunIcon,
} from "@mynaui/icons-react";
import type { ScuttlePlatformApi } from "@scuttle/client-runtime";
import type { PreviewColorScheme, PreviewTab } from "@scuttle/contracts";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { SegmentedControl } from "@/components/ui/SegmentedControl.tsx";
import { cn } from "@/lib/utils";
import {
  COLOR_SCHEME_LABELS,
  displayPreviewAddress,
  formatErrorCount,
  nextColorScheme,
  parsePreviewTarget,
  type PreviewTarget,
  previewErrorCount,
  VIEWPORT_MODES,
  VIEWPORT_SIZE,
  type ViewportMode,
  viewportModeLabel,
} from "./previewModel.ts";

export const FIELD_CLASS =
  "rounded-control bg-chrome shadow-raised focus-within:shadow-[var(--shadow-focus),var(--shadow-raised)]";

const SCHEME_ICON: Record<PreviewColorScheme, UiIcon> = {
  system: MonitorIcon,
  light: SunIcon,
  dark: MoonIcon,
};

const historyStep = (direction: "back" | "forward") =>
  `new Promise((done) => {
    const finish = () => done(true);
    addEventListener("popstate", finish, { once: true });
    addEventListener("pagehide", finish, { once: true });
    setTimeout(finish, 1000);
    history.${direction}();
  })`;

export type PreviewCommand = (
  fallback: string,
  run: (api: ScuttlePlatformApi) => Promise<unknown>,
) => void;

interface PreviewToolbarProps {
  readonly tab: PreviewTab;
  readonly onReload: () => void;
  readonly onInvalidAddress: () => void;
  readonly command: PreviewCommand;
  readonly onShowConsole: () => void;
}

export function PreviewToolbar({
  tab,
  onReload,
  onInvalidAddress,
  command,
  onShowConsole,
}: PreviewToolbarProps) {
  const nextScheme = nextColorScheme(tab.colorScheme);
  const errorCount = previewErrorCount(tab);
  const mode: ViewportMode = tab.mobile ? "mobile" : "desktop";

  const step = (direction: "back" | "forward") =>
    command(`Couldn't go ${direction}.`, async (client) => {
      // A cross-document step tears down the page that ran it, which rejects the call.
      await client
        .evaluatePreviewTab(tab.id, { expression: historyStep(direction) })
        .catch(() => undefined);
      return client.waitForPreviewTab(tab.id, { selector: "body", timeoutMs: 5000 });
    });

  return (
    <div className="flex h-11 shrink-0 items-center gap-1 border-b border-line px-2">
      <Button
        variant="ghost"
        size="icon"
        aria-label="Back"
        title="Back"
        onClick={() => step("back")}
      >
        <Icon icon={ChevronLeftIcon} />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Forward"
        title="Forward"
        onClick={() => step("forward")}
      >
        <Icon icon={ChevronRightIcon} />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Reload page"
        title="Reload"
        onClick={onReload}
      >
        <Icon icon={RefreshIcon} />
      </Button>
      <AddressBar
        key={`${tab.id}:${tab.url}`}
        tab={tab}
        onNavigate={(target: PreviewTarget) =>
          command("Couldn't open that address.", (client) =>
            client.navigatePreviewTab(tab.id, target),
          )
        }
        onInvalid={onInvalidAddress}
      />
      <SegmentedControl
        label="Viewport"
        value={mode}
        options={VIEWPORT_MODES.map((option) => ({
          value: option,
          label: viewportModeLabel(option, tab),
          hint: option === "desktop" ? "Desktop viewport" : "Mobile viewport",
          icon: <Icon icon={option === "desktop" ? MonitorIcon : MobileIcon} />,
        }))}
        onValueChange={(next) =>
          command("Couldn't resize the viewport.", (client) =>
            client.resizePreviewTab(tab.id, VIEWPORT_SIZE[next]),
          )
        }
        className="shrink-0 font-mono tabular-nums"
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
      {errorCount > 0 && (
        <Button
          variant="ghost"
          size="md"
          aria-label={`Console, ${errorCount} ${errorCount === 1 ? "error" : "errors"}`}
          title="Console and network errors"
          onClick={onShowConsole}
          className="gap-1.5 px-1.5 text-danger hover:text-danger"
        >
          <span aria-hidden className="size-1.5 rounded-full bg-danger" />
          <span className="tabular-nums">{formatErrorCount(errorCount)}</span>
        </Button>
      )}
    </div>
  );
}

interface AddressBarProps {
  readonly tab: PreviewTab;
  readonly onNavigate: (target: PreviewTarget) => void;
  readonly onInvalid: () => void;
}

function AddressBar({ tab, onNavigate, onInvalid }: AddressBarProps) {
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
        "flex h-7 min-w-0 flex-1 items-center gap-1.5 px-2.5",
        FIELD_CLASS,
        "rounded-full",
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
    </form>
  );
}
