import { Menu } from "@base-ui/react/menu";
import { Check as CheckIcon, ChevronDown as ChevronDownIcon } from "@mynaui/icons-react";
import { type ReactNode, useEffect, useState } from "react";
import { buttonClass } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MENU_ITEM_CLASS, MenuPopup } from "@/components/ui/Menu.tsx";
import type { WorkspaceTab } from "@/lib/workspaceTabs.ts";
import { isLiveElapsedMutation } from "./useTabListScroll.ts";

export interface OverflowTabItem {
  readonly tab: WorkspaceTab;
  readonly key: string;
  readonly label: string;
  readonly icon: ReactNode;
  readonly active: boolean;
}

export function useTabListOverflowing(list: HTMLElement | null): boolean {
  const [overflowing, setOverflowing] = useState(false);

  useEffect(() => {
    if (list === null) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      // A hidden strip reads a zero width, and has nothing to overflow.
      const width = list.clientWidth;
      setOverflowing(width > 0 && list.scrollWidth > width + 1);
    };
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(measure);
    };
    measure();
    const resize = new ResizeObserver(schedule);
    resize.observe(list);
    const mutation = new MutationObserver((records) => {
      if (records.every(isLiveElapsedMutation)) return;
      schedule();
    });
    mutation.observe(list, { childList: true, subtree: true, characterData: true });
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      mutation.disconnect();
    };
  }, [list]);

  return overflowing;
}

export function WorkspaceTabOverflow({
  list,
  items,
  onSelect,
  overflowing: externalOverflowing,
}: {
  readonly list: HTMLElement | null;
  readonly items: ReadonlyArray<OverflowTabItem> | (() => ReadonlyArray<OverflowTabItem>);
  readonly onSelect: (tab: WorkspaceTab) => void;
  readonly overflowing?: boolean;
}) {
  const measuredOverflowing = useTabListOverflowing(
    externalOverflowing === undefined ? list : null,
  );
  const overflowing = externalOverflowing ?? measuredOverflowing;
  const [open, setOpen] = useState(false);
  if (!overflowing) return null;
  const resolvedItems = open ? (typeof items === "function" ? items() : items) : [];

  return (
    <Menu.Root modal={false} open={open} onOpenChange={setOpen}>
      <Menu.Trigger
        aria-label="Show all open tabs"
        className={buttonClass(
          "ghost",
          "icon-sm",
          "desktop-no-drag shrink-0 text-fg-muted hover:text-fg data-popup-open:bg-(--wash) data-popup-open:text-fg",
        )}
      >
        <Icon icon={ChevronDownIcon} />
      </Menu.Trigger>
      <MenuPopup label="Open tabs" align="end">
        {resolvedItems.map((item) => (
          <Menu.Item
            key={item.key}
            className={MENU_ITEM_CLASS}
            aria-current={item.active ? "true" : undefined}
            onClick={() => onSelect(item.tab)}
          >
            {item.icon}
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.active && <Icon icon={CheckIcon} className="text-fg-muted" />}
          </Menu.Item>
        ))}
      </MenuPopup>
    </Menu.Root>
  );
}
