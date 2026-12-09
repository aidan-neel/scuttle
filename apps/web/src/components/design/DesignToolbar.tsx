import { Menu } from "@base-ui/react/menu";
import {
  ChevronDown as ChevronDownIcon,
  ChevronLeft as ChevronLeftIcon,
  ChevronRight as ChevronRightIcon,
  Code as CodeIcon,
  Config as ConfigIcon,
  Copy as CopyIcon,
  Download as DownloadIcon,
  Grid as GridIcon,
  Play as PlayIcon,
  Plus as PlusIcon,
  Square as SquareIcon,
  TrashTwo as TrashTwoIcon,
  Upload as UploadIcon,
} from "@mynaui/icons-react";
import type { DesignArtboard, DesignFile, DesignPage, DesignToken } from "@scuttle/contracts";
import type { DesignFileId, DesignPageId } from "@scuttle/shared/ids";
import { type SyntheticEvent, useState } from "react";
import { Button, buttonClass } from "@/components/ui/Button.tsx";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import {
  MENU_ITEM_CLASS,
  MENU_ITEM_DANGER_CLASS,
  MenuPopup,
  MenuRadioItem,
  MenuSeparator,
} from "@/components/ui/Menu.tsx";
import { HorizontalSlidingIndicator } from "@/components/ui/SlidingTabIndicator.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { cn } from "@/lib/utils.ts";
import { copyArtboardHtml, copyArtboardJsx, downloadArtboardPng } from "./designActions.ts";
import type { DesignViewMode } from "./designCanvasModel.ts";
import { warmDesignFile } from "./useThreadDesign.ts";

interface DesignToolbarProps {
  readonly files: ReadonlyArray<DesignFile>;
  readonly activeFile: DesignFile;
  readonly onSelectFile: (fileId: DesignFileId) => void;
  readonly onCreateFile: () => void;
  readonly onDeleteFile: () => Promise<void>;
  readonly pages: ReadonlyArray<DesignPage>;
  readonly activePage: DesignPage | null;
  readonly onSelectPage: (pageId: DesignPageId) => void;
  readonly onAddPage: () => void;
  readonly viewMode: DesignViewMode;
  readonly onViewModeChange: (mode: DesignViewMode) => void;
  readonly stepper: { readonly index: number; readonly total: number } | null;
  readonly onStep: (direction: 1 | -1) => void;
  readonly onPlay: () => void;
  readonly inspectorOpen: boolean;
  readonly onToggleInspector: () => void;
  readonly shareTarget: DesignArtboard | null;
  readonly tokens: ReadonlyArray<DesignToken>;
}

const TRIGGER =
  "flex h-7 min-w-0 cursor-pointer items-center gap-1 rounded-control px-2 text-label text-fg outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-(--wash) focus-visible:shadow-focus data-popup-open:bg-(--wash)";

const VIEW_MODES: ReadonlyArray<{ id: DesignViewMode; label: string; icon: UiIcon }> = [
  { id: "grid", label: "Grid view — all artboards", icon: GridIcon },
  { id: "single", label: "Single view — one artboard", icon: SquareIcon },
];

export function DesignToolbar(props: DesignToolbarProps) {
  const { files, activeFile, pages, activePage, viewMode, stepper } = props;
  const [confirmDelete, setConfirmDelete] = useState(false);

  const warmFileAt = (event: SyntheticEvent<HTMLElement>) => {
    if (!(event.target instanceof Element)) return;
    const item = event.target.closest('[role="menuitemradio"]');
    const items = [...event.currentTarget.querySelectorAll('[role="menuitemradio"]')];
    const file = item === null ? undefined : files[items.indexOf(item)];
    if (file !== undefined) warmDesignFile(file.id);
  };

  return (
    <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-2">
      <Menu.Root>
        <Menu.Trigger className={cn(TRIGGER, "max-w-48")}>
          <span className="truncate font-medium">{activeFile.name}</span>
          <Icon icon={ChevronDownIcon} className="size-3.5 shrink-0 text-fg-muted" />
        </Menu.Trigger>
        <MenuPopup label="Design files" className="max-w-72">
          <Menu.RadioGroup
            value={activeFile.id}
            onPointerOver={warmFileAt}
            onFocus={warmFileAt}
            onValueChange={(value) => {
              const next = files.find((f) => f.id === value);
              if (next) props.onSelectFile(next.id);
            }}
          >
            {files.map((file) => (
              <MenuRadioItem key={file.id} value={file.id}>
                <span className="truncate">{file.name}</span>
              </MenuRadioItem>
            ))}
          </Menu.RadioGroup>
          <MenuSeparator />
          <Menu.Item onClick={props.onCreateFile} className={MENU_ITEM_CLASS}>
            <Icon icon={PlusIcon} className="text-fg-muted" />
            New design file
          </Menu.Item>
          <Menu.Item onClick={() => setConfirmDelete(true)} className={MENU_ITEM_DANGER_CLASS}>
            <Icon icon={TrashTwoIcon} />
            Delete file
          </Menu.Item>
        </MenuPopup>
      </Menu.Root>

      <Menu.Root>
        <Menu.Trigger className={cn(TRIGGER, "max-w-36")}>
          <span className="truncate">{activePage?.name ?? "No pages"}</span>
          <Icon icon={ChevronDownIcon} className="size-3.5 shrink-0 text-fg-muted" />
        </Menu.Trigger>
        <MenuPopup label="Pages" className="max-w-64">
          <Menu.RadioGroup
            value={activePage?.id ?? ""}
            onValueChange={(value) => {
              const next = pages.find((p) => p.id === value);
              if (next) props.onSelectPage(next.id);
            }}
          >
            {pages.map((page) => (
              <MenuRadioItem key={page.id} value={page.id}>
                <span className="truncate">{page.name}</span>
              </MenuRadioItem>
            ))}
          </Menu.RadioGroup>
          {pages.length > 0 && <MenuSeparator />}
          <Menu.Item onClick={props.onAddPage} className={MENU_ITEM_CLASS}>
            <Icon icon={PlusIcon} className="text-fg-muted" />
            Add page
          </Menu.Item>
        </MenuPopup>
      </Menu.Root>

      <div
        role="radiogroup"
        aria-label="Canvas view"
        className="relative ml-1 flex items-center gap-0.5 rounded-control bg-panel p-0.5 shadow-[inset_0_0_0_1px_var(--color-edge)]"
      >
        <HorizontalSlidingIndicator
          activeKey={viewMode}
          className="rounded-chip bg-selected shadow-[inset_0_0_0_1px_var(--color-edge)]"
        />
        {VIEW_MODES.map((mode) => (
          <Tooltip key={mode.id} content={mode.label}>
            <button
              type="button"
              tabIndex={0}
              role="radio"
              aria-checked={viewMode === mode.id}
              aria-label={mode.label}
              onClick={() => props.onViewModeChange(mode.id)}
              className="relative grid size-6 cursor-pointer place-items-center rounded-chip text-fg-muted outline-none transition-colors duration-(--dur-hover) hover:text-fg focus-visible:shadow-focus aria-checked:text-fg"
            >
              <Icon icon={mode.icon} className="relative size-3.5" />
            </button>
          </Tooltip>
        ))}
      </div>

      {stepper !== null && (
        <div className="flex items-center text-meta text-fg-muted tabular-nums">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Previous artboard"
            onClick={() => props.onStep(-1)}
          >
            <Icon icon={ChevronLeftIcon} />
          </Button>
          <span className="min-w-9 text-center font-mono">
            {stepper.index + 1}/{stepper.total}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Next artboard"
            onClick={() => props.onStep(1)}
          >
            <Icon icon={ChevronRightIcon} />
          </Button>
        </div>
      )}

      <span className="flex-1" />

      <Button
        variant="ghost"
        size="icon"
        aria-label="Present"
        tooltip="Present (Esc to exit)"
        disabled={props.shareTarget === null}
        onClick={props.onPlay}
      >
        <Icon icon={PlayIcon} />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Inspector"
        aria-pressed={props.inspectorOpen}
        onClick={props.onToggleInspector}
        className={props.inspectorOpen ? "bg-(--wash) text-fg" : undefined}
      >
        <Icon icon={ConfigIcon} />
      </Button>
      <span aria-hidden className="mx-1 h-4 w-px bg-edge" />
      <ShareMenu artboard={props.shareTarget} tokens={props.tokens} />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${activeFile.name}?`}
        description="Its pages, artboards, and comments are removed for you and the agent. This can't be undone."
        confirmLabel="Delete file"
        onConfirm={props.onDeleteFile}
      />
    </div>
  );
}

type ShareStatus =
  | { readonly kind: "idle" }
  | { readonly kind: "busy" }
  | { readonly kind: "done"; readonly message: string }
  | { readonly kind: "failed"; readonly message: string };

function ShareMenu({
  artboard,
  tokens,
}: {
  readonly artboard: DesignArtboard | null;
  readonly tokens: ReadonlyArray<DesignToken>;
}) {
  const [status, setStatus] = useState<ShareStatus>({ kind: "idle" });

  const run = async (action: () => Promise<string>, failure: string) => {
    setStatus({ kind: "busy" });
    try {
      setStatus({ kind: "done", message: await action() });
    } catch {
      setStatus({ kind: "failed", message: failure });
    }
    window.setTimeout(() => setStatus({ kind: "idle" }), 2200);
  };

  const items: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly icon: UiIcon;
    readonly failure: string;
    readonly action: (artboard: DesignArtboard) => Promise<string>;
  }> = [
    {
      id: "png",
      label: "Export 2x PNG",
      icon: DownloadIcon,
      failure: "Export failed",
      action: async (a) => {
        const result = await downloadArtboardPng(a);
        return `Exported ${result.width * result.scale}×${result.height * result.scale} PNG`;
      },
    },
    {
      id: "jsx-tailwind",
      label: "Copy JSX (Tailwind)",
      icon: CodeIcon,
      failure: "Copy failed",
      action: async (a) => {
        await copyArtboardJsx(a, "tailwind");
        return "Copied JSX";
      },
    },
    {
      id: "jsx-inline",
      label: "Copy JSX (inline styles)",
      icon: CodeIcon,
      failure: "Copy failed",
      action: async (a) => {
        await copyArtboardJsx(a, "inline-styles");
        return "Copied JSX";
      },
    },
    {
      id: "html",
      label: "Copy HTML",
      icon: CopyIcon,
      failure: "Copy failed",
      action: async (a) => {
        await copyArtboardHtml(a, tokens);
        return "Copied HTML";
      },
    },
  ];

  const label =
    status.kind === "done" || status.kind === "failed"
      ? status.message
      : status.kind === "busy"
        ? "Working…"
        : "Share";

  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label="Share"
        disabled={artboard === null}
        className={buttonClass(
          "ghost",
          "md",
          cn(
            "data-popup-open:bg-(--wash) data-popup-open:text-fg",
            status.kind === "failed" && "text-danger",
          ),
        )}
      >
        <Icon icon={UploadIcon} />
        <span aria-hidden>{label}</span>
      </Menu.Trigger>
      <span role="status" aria-live="polite" className="sr-only">
        {status.kind === "done" || status.kind === "failed" ? status.message : ""}
      </span>
      <MenuPopup label="Share artboard" align="end" className="min-w-52">
        {artboard !== null && (
          <p className="truncate px-2 pt-1 pb-1.5 text-meta text-fg-muted">{artboard.name}</p>
        )}
        {items.map((item) => (
          <Menu.Item
            key={item.id}
            disabled={artboard === null || status.kind === "busy"}
            onClick={() => artboard !== null && void run(() => item.action(artboard), item.failure)}
            className={MENU_ITEM_CLASS}
          >
            <Icon icon={item.icon} className="text-fg-muted" />
            {item.label}
          </Menu.Item>
        ))}
      </MenuPopup>
    </Menu.Root>
  );
}
