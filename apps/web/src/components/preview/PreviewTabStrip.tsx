import { Globe as GlobeIcon, Plus as PlusIcon, X as XIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { PreviewTab } from "@scuttle/contracts";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { HorizontalSlidingIndicator } from "@/components/ui/SlidingTabIndicator.tsx";
import { getPlatformApi } from "@/lib/platformEvents.ts";
import { cn } from "@/lib/utils";
import { displayPreviewAddress } from "./previewModel.ts";

interface PreviewTabStripProps {
  readonly tabs: ReadonlyArray<PreviewTab>;
  readonly activeId: string | null;
  readonly onSelect: (tabId: string) => void;
  readonly onCloseError: (message: string | null) => void;
  readonly onNewTab: () => void;
}

export function PreviewTabStrip({
  tabs,
  activeId,
  onSelect,
  onCloseError,
  onNewTab,
}: PreviewTabStripProps) {
  const closeTab = (tabId: string) => {
    onCloseError(null);
    void getPlatformApi()
      .then((api) => api.closePreviewTab(tabId))
      .catch((cause: unknown) => onCloseError(describeApiError(cause, "Couldn't close the tab.")));
  };
  return (
    <div className="flex min-w-0 flex-1 items-center gap-0.5">
      <div
        role="tablist"
        aria-label="Browser tabs"
        className="relative flex min-w-0 gap-0.5 overflow-x-auto scrollbar-none"
      >
        <HorizontalSlidingIndicator
          activeKey={activeId}
          selector="[data-tab-active]"
          className="rounded-control bg-raised shadow-raised"
        />
        {tabs.map((tab) => (
          <TabPill
            key={tab.id}
            tab={tab}
            active={tab.id === activeId}
            onSelect={() => onSelect(tab.id)}
            onClose={() => closeTab(tab.id)}
          />
        ))}
      </div>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="New browser tab"
        onClick={onNewTab}
        className={cn("shrink-0", activeId === null && "bg-(--wash) text-fg")}
      >
        <Icon icon={PlusIcon} />
      </Button>
    </div>
  );
}

function TabPill({
  tab,
  active,
  onSelect,
  onClose,
}: {
  readonly tab: PreviewTab;
  readonly active: boolean;
  readonly onSelect: () => void;
  readonly onClose: () => void;
}) {
  const label = tab.title || displayPreviewAddress(tab.url) || "New tab";
  return (
    <div
      data-tab-active={active || undefined}
      className={cn(
        "group/tab relative flex h-7 max-w-44 min-w-0 shrink-0 items-center rounded-control text-label transition-[background-color,color] duration-(--dur-hover) ease-hover",
        active ? "text-fg" : "text-fg-muted hover:bg-(--wash) hover:text-fg",
      )}
    >
      <button
        type="button"
        tabIndex={0}
        role="tab"
        aria-selected={active}
        onClick={onSelect}
        title={tab.url}
        className="relative z-10 flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-control pl-2 outline-none focus-visible:shadow-focus"
      >
        {tab.loading ? (
          <DotSpinner variant="loading" label="Loading" className="size-[0.8125rem]" />
        ) : (
          <Icon icon={GlobeIcon} className="size-[0.8125rem] shrink-0 text-fg-faint" />
        )}
        <span className="min-w-0 truncate">{label}</span>
      </button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Close ${label}`}
        onClick={onClose}
        className={cn(
          "relative z-10 mx-0.5 size-5 transition-opacity",
          !active && "opacity-0 group-hover/tab:opacity-100 focus-visible:opacity-100",
        )}
      >
        <Icon icon={XIcon} className="size-[0.8125rem]" />
      </Button>
    </div>
  );
}
