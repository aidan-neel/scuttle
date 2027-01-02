import {
  Folder as FolderIcon,
  Globe as GlobeIcon,
  Paint as PaintIcon,
  Plus as PlusIcon,
  Search as SearchIcon,
  Terminal as TerminalIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { KeyCap } from "@/components/captains/primitives";
import { Button } from "@/components/ui/Button.tsx";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { moveRovingFocus } from "@/lib/rovingFocus.ts";
import { cn } from "@/lib/utils";
import {
  GoalsAndLimits,
  NeedsYouSection,
  PagesAndDiffs,
  PullRequestsSection,
  ServicesSection,
  SubagentsSection,
} from "./HubSections.tsx";
import {
  filterHub,
  HUB_TILE_LABELS,
  type HubData,
  type HubService,
  type HubTile,
} from "./hubModel.ts";
import { PaneEmpty, PaneFailed, type PaneLoad, PaneLoading } from "./PaneNotice.tsx";
import type { CaptainTab } from "./tabModel.ts";

const NO_DATA: HubData = {
  requests: [],
  goals: [],
  limits: [],
  limitsResetAt: null,
  subagents: [],
  pullRequests: [],
  pages: [],
  diffs: [],
  services: [],
};

const TILES: Record<HubTile, { readonly icon: UiIcon; readonly tab: CaptainTab }> = {
  preview: { icon: GlobeIcon, tab: { kind: "preview", url: null } },
  design: { icon: PaintIcon, tab: { kind: "design" } },
  terminal: { icon: TerminalIcon, tab: { kind: "terminal", terminalId: null } },
  files: { icon: FolderIcon, tab: { kind: "files", path: null } },
  "side-chat": { icon: PlusIcon, tab: { kind: "side-chat", chatId: null } },
};

const TYPING_TARGET =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="dialog"]';

function useSlashFocus() {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "/" || event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target instanceof Element && event.target.closest(TYPING_TARGET) !== null) return;
      event.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  return inputRef;
}

export interface NewTabHubProps {
  readonly hub: PaneLoad<HubData>;
  readonly keepAwake: boolean;
  readonly onKeepAwakeChange: (keepAwake: boolean) => void;
  readonly onOpen: (tab: CaptainTab) => void;
  readonly onOpenService: (service: HubService) => void;
  readonly className?: string;
}

export function NewTabHub({
  hub,
  keepAwake,
  onKeepAwakeChange,
  onOpen,
  onOpenService,
  className,
}: NewTabHubProps) {
  const [query, setQuery] = useState("");
  const inputRef = useSlashFocus();
  const resultsRef = useRef<HTMLDivElement>(null);
  const searching = query.trim() !== "";
  const results = filterHub(hub.kind === "ready" ? hub.value : NO_DATA, query);
  const section = { data: results.data, searching, onOpen };

  const firstResult = () => {
    const list = resultsRef.current;
    // A tile or row beats its section's header, which only opens the whole list.
    return (
      list?.querySelector<HTMLElement>("[data-hub-hit]") ??
      list?.querySelector<HTMLElement>("[data-roving-item]")
    );
  };

  const onSearchKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && searching) {
      event.preventDefault();
      firstResult()?.click();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      resultsRef.current?.querySelector<HTMLElement>("[data-roving-item]")?.focus();
    } else if (event.key === "Escape" && query !== "") {
      event.preventDefault();
      event.stopPropagation();
      setQuery("");
    }
  };

  return (
    <div
      className={cn(
        "scrollbar-none @container flex min-h-0 flex-1 flex-col overflow-y-auto px-[1.125rem] pt-1.5 pb-4",
        className,
      )}
    >
      <div
        role="search"
        className="flex h-10.5 shrink-0 items-center gap-2.5 rounded-card bg-composer shadow-raised pr-2.5 pl-3 focus-within:shadow-focus"
      >
        <Icon icon={SearchIcon} className="size-[1.0625rem] shrink-0 text-fg-muted" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onSearchKeyDown}
          placeholder="Search or open anything"
          aria-label="Search or open anything"
          aria-keyshortcuts="/"
          autoComplete="off"
          spellCheck={false}
          className="h-full min-w-0 flex-1 bg-transparent text-body text-fg outline-none placeholder:text-fg-faint"
        />
        {query === "" ? (
          <KeyCap>/</KeyCap>
        ) : (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Clear"
            onClick={() => {
              setQuery("");
              inputRef.current?.focus();
            }}
          >
            <Icon icon={XIcon} />
          </Button>
        )}
      </div>
      <div
        ref={resultsRef}
        onKeyDown={moveRovingFocus}
        className="mt-3.5 flex shrink-0 flex-col gap-3.5"
      >
        {results.tiles.length > 0 && (
          <div className="grid grid-cols-5 gap-2">
            {results.tiles.map((tile) => (
              <button
                key={tile}
                type="button"
                tabIndex={0}
                data-roving-item
                data-hub-hit
                onClick={() => onOpen(TILES[tile].tab)}
                className="flex h-16 min-w-0 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-card bg-panel shadow-raised px-1 text-button font-medium text-fg outline-none transition-[background-color,transform] duration-(--dur-hover) ease-hover hover:bg-raised focus-visible:shadow-focus active:scale-[0.98]"
              >
                <Icon icon={TILES[tile].icon} className="size-[1.1875rem] text-fg-secondary" />
                <span className="max-w-full truncate">{HUB_TILE_LABELS[tile]}</span>
              </button>
            ))}
          </div>
        )}
        <div className="flex flex-col gap-3 empty:hidden">
          <NeedsYouSection {...section} />
          <GoalsAndLimits {...section} />
          <SubagentsSection {...section} />
          <PullRequestsSection {...section} />
          <PagesAndDiffs {...section} />
          <ServicesSection
            {...section}
            onOpenService={onOpenService}
            keepAwake={keepAwake}
            onKeepAwakeChange={onKeepAwakeChange}
          />
        </div>
        {hub.kind === "loading" && <PaneLoading />}
        {hub.kind === "failed" && <PaneFailed onRetry={hub.onRetry} />}
        {hub.kind === "ready" && results.empty && <PaneEmpty label="No matches" />}
      </div>
    </div>
  );
}
