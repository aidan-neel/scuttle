import {
  MaximizeOne as ExpandIcon,
  MinimizeOne as CollapseIcon,
  PanelRight as PanelRightIcon,
  Plus as PlusIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import { type KeyboardEvent, type MouseEvent, useEffect, useLayoutEffect, useRef } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import { tabLabel, TabGlyph } from "./tabLook.tsx";
import { type CaptainPane, type CaptainTab, tabId } from "./tabModel.ts";

const MIDDLE_BUTTON = 1;

const EDGE_FADE =
  "[--fade-end:0px] [--fade-start:0px] mask-[linear-gradient(to_right,transparent,black_var(--fade-start),black_calc(100%-var(--fade-end)),transparent)] data-overflow-end:[--fade-end:0.5rem] data-overflow-start:[--fade-start:0.5rem]";

const markOverflow = (list: HTMLElement) => {
  const hidden = list.scrollWidth - list.clientWidth - list.scrollLeft;
  list.toggleAttribute("data-overflow-start", list.scrollLeft > 1);
  list.toggleAttribute("data-overflow-end", hidden > 1);
};

function useStripScroll(activeId: string, tabCount: number) {
  const listRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const list = listRef.current;
    if (list === null) return;
    list
      .querySelector('[role="tab"][aria-selected="true"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    markOverflow(list);
  }, [activeId, tabCount]);

  useEffect(() => {
    const list = listRef.current;
    if (list === null) return;
    const update = () => markOverflow(list);
    // React's onWheel is passive, so it cannot stop the page from scrolling instead.
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.deltaX !== 0 || list.scrollWidth <= list.clientWidth) return;
      event.preventDefault();
      list.scrollLeft += event.deltaY;
    };
    const resize = new ResizeObserver(update);
    resize.observe(list);
    list.addEventListener("scroll", update, { passive: true });
    list.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      resize.disconnect();
      list.removeEventListener("scroll", update);
      list.removeEventListener("wheel", onWheel);
    };
  }, []);

  return listRef;
}

const nextIndex = (key: string, index: number, count: number): number | null => {
  if (key === "ArrowRight") return (index + 1) % count;
  if (key === "ArrowLeft") return (index - 1 + count) % count;
  if (key === "Home") return 0;
  return key === "End" ? count - 1 : null;
};

function StripTab({
  tab,
  selected,
  closable,
  panelId,
  onActivate,
  onClose,
}: {
  readonly tab: CaptainTab;
  readonly selected: boolean;
  readonly closable: boolean;
  readonly panelId: string;
  readonly onActivate: () => void;
  readonly onClose: () => void;
}) {
  const label = tabLabel(tab);
  const closeOnMiddle = (event: MouseEvent) => {
    if (event.button !== MIDDLE_BUTTON || !closable) return;
    event.preventDefault();
    onClose();
  };
  const holdAutoscroll = (event: MouseEvent) => {
    if (event.button === MIDDLE_BUTTON) event.preventDefault();
  };

  return (
    <div
      role="presentation"
      onAuxClick={closeOnMiddle}
      onMouseDown={holdAutoscroll}
      className={cn(
        "relative flex h-7 max-w-52 shrink-0 items-center rounded-control transition-colors duration-(--dur-hover) ease-hover",
        selected ? "bg-selected text-fg" : "text-fg-muted hover:bg-(--wash) hover:text-fg",
      )}
    >
      <button
        type="button"
        role="tab"
        id={`${panelId}-${tabId(tab)}`}
        aria-selected={selected}
        aria-controls={panelId}
        aria-keyshortcuts={closable ? "Delete" : undefined}
        tabIndex={selected ? 0 : -1}
        title={label}
        onClick={onActivate}
        className={cn(
          "flex h-full min-w-0 cursor-pointer items-center gap-1.5 rounded-control pl-[0.5625rem] text-button outline-none select-none focus-visible:shadow-focus",
          selected ? "font-semibold" : "font-normal",
          selected && closable ? "pr-[1.5625rem]" : "pr-2.5",
        )}
      >
        <TabGlyph kind={tab.kind} />
        <span className="truncate">{label}</span>
      </button>
      {selected && closable && (
        <button
          type="button"
          tabIndex={-1}
          aria-label={`Close ${label}`}
          title="Close"
          onClick={onClose}
          className="absolute right-0.5 grid size-[1.3125rem] cursor-pointer place-items-center rounded-chip text-fg-faint outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-(--wash-strong) hover:text-fg"
        >
          <Icon icon={XIcon} className="size-[0.8125rem]" />
        </button>
      )}
    </div>
  );
}

export function CaptainTabStrip({
  pane,
  label,
  panelId,
  expanded,
  onActivate,
  onClose,
  onNewTab,
  onToggleExpanded,
  onTogglePanel,
  className,
}: {
  readonly pane: CaptainPane;
  readonly label: string;
  readonly panelId: string;
  readonly expanded: boolean;
  readonly onActivate: (id: string) => void;
  readonly onClose: (id: string) => void;
  readonly onNewTab: () => void;
  readonly onToggleExpanded: () => void;
  readonly onTogglePanel?: (() => void) | undefined;
  readonly className?: string;
}) {
  const listRef = useStripScroll(pane.activeId, pane.tabs.length);
  const closable = pane.tabs.length > 1 || pane.tabs[0]?.kind !== "new-tab";

  const focusActive = () =>
    requestAnimationFrame(() =>
      listRef.current?.querySelector<HTMLElement>('[role="tab"][tabindex="0"]')?.focus(),
    );

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === "Delete" && closable) {
      event.preventDefault();
      onClose(pane.activeId);
      focusActive();
      return;
    }
    const index = pane.tabs.findIndex((tab) => tabId(tab) === pane.activeId);
    const next = nextIndex(event.key, index, pane.tabs.length);
    const target = next === null ? undefined : pane.tabs[next];
    if (target === undefined) return;
    event.preventDefault();
    onActivate(tabId(target));
    focusActive();
  };

  return (
    <div className={cn("flex h-11 shrink-0 items-center gap-0.5 px-2", className)}>
      <div
        ref={listRef}
        role="tablist"
        aria-label={label}
        onKeyDown={onKeyDown}
        className={cn(
          "scrollbar-none relative -mx-0.5 flex h-full min-w-0 items-center gap-0.5 overflow-x-auto px-0.5",
          EDGE_FADE,
        )}
      >
        {pane.tabs.map((tab) => {
          const id = tabId(tab);
          return (
            <StripTab
              key={id}
              tab={tab}
              selected={id === pane.activeId}
              closable={closable}
              panelId={panelId}
              onActivate={() => onActivate(id)}
              onClose={() => onClose(id)}
            />
          );
        })}
      </div>
      <Button
        variant="ghost"
        size="icon"
        aria-label="New tab"
        tooltipSide="bottom"
        className="text-fg-muted"
        onClick={onNewTab}
      >
        <Icon icon={PlusIcon} />
      </Button>
      <div className="min-w-2 flex-1" />
      <Button
        variant="ghost"
        size="icon"
        aria-label={expanded ? "Collapse" : "Expand"}
        tooltipSide="bottom"
        className="text-fg-muted"
        onClick={onToggleExpanded}
      >
        <Icon icon={expanded ? CollapseIcon : ExpandIcon} />
      </Button>
      {onTogglePanel !== undefined && (
        <Button
          variant="ghost"
          size="icon"
          aria-label="Hide panel"
          tooltipSide="bottom"
          className="text-fg"
          onClick={onTogglePanel}
        >
          <Icon icon={PanelRightIcon} />
        </Button>
      )}
    </div>
  );
}
