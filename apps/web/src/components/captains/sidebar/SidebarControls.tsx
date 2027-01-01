import { Menu } from "@base-ui/react/menu";
import { Check, Filter, Tag } from "@mynaui/icons-react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import {
  ContextMenuSubmenu,
  MENU_ITEM_CLASS,
  MenuGroup,
  MenuPopup,
  MenuRadioItem,
  MenuSeparator,
} from "@/components/ui/Menu.tsx";
import { cn } from "@/lib/utils";
import { isFiltering, NO_FILTERS, type SidebarFilters, type StatusFilter } from "./sidebarModel.ts";
import type { SidebarPrefs } from "./sidebarPrefs.ts";

const GROUPS: ReadonlyArray<{ value: SidebarPrefs["groupBy"]; label: string }> = [
  { value: "projects", label: "Projects" },
  { value: "folders", label: "Folders" },
  { value: "none", label: "None" },
];
const DENSITIES: ReadonlyArray<{ value: SidebarPrefs["density"]; label: string }> = [
  { value: "detailed", label: "Detailed" },
  { value: "compact", label: "Compact" },
];
const STATUSES: ReadonlyArray<{ value: StatusFilter; label: string }> = [
  { value: "needs-you", label: "Needs you" },
  { value: "working", label: "Working" },
  { value: "unread", label: "Unread" },
];

const toggled = <T,>(list: ReadonlyArray<T>, value: T): ReadonlyArray<T> =>
  list.includes(value) ? list.filter((item) => item !== value) : [...list, value];

export function SidebarControls({
  prefs,
  onPrefsChange,
  filters,
  onFiltersChange,
  tags,
}: {
  readonly prefs: SidebarPrefs;
  readonly onPrefsChange: (prefs: SidebarPrefs) => void;
  readonly filters: SidebarFilters;
  readonly onFiltersChange: (filters: SidebarFilters) => void;
  readonly tags: ReadonlyArray<string>;
}) {
  const filtering = isFiltering(filters);

  return (
    <Menu.Root>
      <Menu.Trigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={filtering ? "View, filtered" : "View"}
            className={cn("text-fg-muted", filtering && "bg-selected text-fg")}
          >
            <Icon icon={Filter} className="size-3.5" />
          </Button>
        }
      />
      <MenuPopup label="View" align="end" className="max-h-[min(32rem,var(--available-height))]">
        <MenuGroup label="Group by">
          <Menu.RadioGroup
            value={prefs.groupBy}
            onValueChange={(groupBy: SidebarPrefs["groupBy"]) =>
              onPrefsChange({ ...prefs, groupBy })
            }
          >
            {GROUPS.map(({ value, label }) => (
              <MenuRadioItem key={value} value={value}>
                {label}
              </MenuRadioItem>
            ))}
          </Menu.RadioGroup>
        </MenuGroup>
        <MenuSeparator />
        <MenuGroup label="Density">
          <Menu.RadioGroup
            value={prefs.density}
            onValueChange={(density: SidebarPrefs["density"]) =>
              onPrefsChange({ ...prefs, density })
            }
          >
            {DENSITIES.map(({ value, label }) => (
              <MenuRadioItem key={value} value={value}>
                {label}
              </MenuRadioItem>
            ))}
          </Menu.RadioGroup>
        </MenuGroup>
        <MenuSeparator />
        <MenuGroup label="Filters">
          {STATUSES.map(({ value, label }) => (
            <FilterItem
              key={value}
              label={label}
              checked={filters.statuses.includes(value)}
              onToggle={() =>
                onFiltersChange({ ...filters, statuses: toggled(filters.statuses, value) })
              }
            />
          ))}
          {tags.length > 0 && (
            <ContextMenuSubmenu label="Tags" trigger="Tags">
              {tags.map((tag) => (
                <FilterItem
                  key={tag}
                  label={tag}
                  icon
                  checked={filters.tags.includes(tag)}
                  onToggle={() => onFiltersChange({ ...filters, tags: toggled(filters.tags, tag) })}
                />
              ))}
            </ContextMenuSubmenu>
          )}
        </MenuGroup>
        {filtering && (
          <>
            <MenuSeparator />
            <Menu.Item onClick={() => onFiltersChange(NO_FILTERS)} className={MENU_ITEM_CLASS}>
              Clear filters
            </Menu.Item>
          </>
        )}
      </MenuPopup>
    </Menu.Root>
  );
}

function FilterItem({
  label,
  icon = false,
  checked,
  onToggle,
}: {
  readonly label: string;
  readonly icon?: boolean;
  readonly checked: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <Menu.CheckboxItem checked={checked} onCheckedChange={onToggle} className={MENU_ITEM_CLASS}>
      {icon && <Icon icon={Tag} className="text-fg-muted" />}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <Menu.CheckboxItemIndicator>
        <Icon icon={Check} />
      </Menu.CheckboxItemIndicator>
    </Menu.CheckboxItem>
  );
}
