import { Menu } from "@base-ui/react/menu";
import { Check as CheckIcon, ChevronDown as ChevronDownIcon } from "@mynaui/icons-react";
import { useEffect, useState } from "react";
import { buttonClass } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MENU_ITEM_CLASS, MenuPopup } from "@/components/ui/Menu.tsx";
import type { WorkspaceTab } from "@/lib/workspaceTabs.ts";

export interface OverflowTabItem {
  readonly tab: WorkspaceTab;
  readonly key: string;
  readonly label: string;
  readonly active: boolean;
}

// Whether the tab list is wider than its viewport, so hidden tabs need a way to be reached.
export function useTabListOverflowing(list: HTMLElement | null): boolean {
  const [overflowing, setOverflowing] = useState(false);

  useEffect(() => {
    if (list === null) return;
    const measure = () => setOverflowing(list.scrollWidth > list.clientWidth + 1);
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(list);
    const mutation = new MutationObserver(measure);
    mutation.observe(list, { childList: true, subtree: true, characterData: true });
    return () => {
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
}: {
  readonly list: HTMLElement | null;
  readonly items: ReadonlyArray<OverflowTabItem>;
  readonly onSelect: (tab: WorkspaceTab) => void;
}) {
  const overflowing = useTabListOverflowing(list);
  if (!overflowing) return null;

  return (
    <Menu.Root>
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
        {items.map((item) => (
          <Menu.Item
            key={item.key}
            className={MENU_ITEM_CLASS}
            aria-current={item.active ? "true" : undefined}
            onClick={() => onSelect(item.tab)}
          >
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.active && <Icon icon={CheckIcon} className="text-fg-muted" />}
          </Menu.Item>
        ))}
      </MenuPopup>
    </Menu.Root>
  );
}
