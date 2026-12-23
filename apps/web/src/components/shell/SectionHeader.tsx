import { Menu } from "@base-ui/react/menu";
import { Plus as PlusIcon, Dots as DotsIcon, Check as CheckIcon } from "@mynaui/icons-react";
import type { Ref } from "react";
import { Button, buttonClass } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import {
  MENU_ITEM_CLASS,
  MenuGroup,
  MenuPopup,
  MenuRadioItem,
  MenuSeparator,
} from "@/components/ui/Menu.tsx";

export type SectionMenuEntry =
  | {
      readonly kind: "action";
      readonly label: string;
      readonly onSelect: () => void;
      readonly disabled?: boolean;
    }
  | {
      readonly kind: "toggle";
      readonly label: string;
      readonly checked: boolean;
      readonly disabled?: boolean;
      readonly onCheckedChange: (checked: boolean) => void;
    }
  | {
      readonly kind: "choice";
      readonly label: string;
      readonly value: string;
      readonly options: ReadonlyArray<{ readonly value: string; readonly label: string }>;
      readonly onValueChange: (value: string) => void;
    }
  | { readonly kind: "separator" };

const ITEM_CLASS = MENU_ITEM_CLASS;

export const normalizeSectionMenu = (
  entries: ReadonlyArray<SectionMenuEntry>,
): ReadonlyArray<SectionMenuEntry> => {
  const normalized: SectionMenuEntry[] = [];

  for (const entry of entries) {
    const isSeparator = entry.kind === "separator";
    if (isSeparator && (normalized.length === 0 || normalized.at(-1)?.kind === "separator")) {
      continue;
    }
    normalized.push(entry);
  }

  while (normalized.at(-1)?.kind === "separator") normalized.pop();
  return normalized;
};

function MenuEntry({ entry }: { readonly entry: SectionMenuEntry }) {
  switch (entry.kind) {
    case "action":
      return (
        <Menu.Item className={ITEM_CLASS} disabled={entry.disabled} onClick={entry.onSelect}>
          {entry.label}
        </Menu.Item>
      );
    case "toggle":
      return (
        <Menu.CheckboxItem
          className={ITEM_CLASS}
          checked={entry.checked}
          disabled={entry.disabled}
          onCheckedChange={entry.onCheckedChange}
        >
          <span className="min-w-0 flex-1">{entry.label}</span>
          <Menu.CheckboxItemIndicator className="text-fg">
            <Icon icon={CheckIcon} className="size-[0.9375rem]" />
          </Menu.CheckboxItemIndicator>
        </Menu.CheckboxItem>
      );
    case "choice":
      return (
        <MenuGroup label={entry.label}>
          <Menu.RadioGroup
            value={entry.value}
            onValueChange={(next: unknown) => {
              const picked = entry.options.find((option) => option.value === next);
              if (picked !== undefined) entry.onValueChange(picked.value);
            }}
          >
            {entry.options.map((option) => (
              <MenuRadioItem key={option.value} value={option.value}>
                {option.label}
              </MenuRadioItem>
            ))}
          </Menu.RadioGroup>
        </MenuGroup>
      );
    case "separator":
      return <MenuSeparator />;
  }
}

interface SectionHeaderProps {
  id: string;
  title: string;
  addLabel: string;
  onAdd?: () => void;
  addRef?: Ref<HTMLButtonElement>;
  menu?: ReadonlyArray<SectionMenuEntry>;
}

export function SectionHeader({ id, title, addLabel, onAdd, addRef, menu }: SectionHeaderProps) {
  const normalizedMenu = menu === undefined ? undefined : normalizeSectionMenu(menu);

  return (
    <div className="group/header flex h-7 items-center gap-0.5 pr-1 pl-2">
      <h2 id={id} className="flex-1 text-meta font-medium text-fg-muted">
        {title}
      </h2>
      <Button ref={addRef} variant="ghost" size="icon-sm" aria-label={addLabel} onClick={onAdd}>
        <Icon icon={PlusIcon} />
      </Button>
      {normalizedMenu !== undefined && (
        <Menu.Root modal={false}>
          <Tooltip content={`${title} options`}>
            <Menu.Trigger
              aria-label={`${title} options`}
              className={buttonClass("ghost", "icon-sm", "data-popup-open:bg-(--wash)")}
            >
              <Icon icon={DotsIcon} />
            </Menu.Trigger>
          </Tooltip>
          <MenuPopup label={`${title} options`}>
            {normalizedMenu.map((entry, index) => (
              <MenuEntry key={`${entry.kind}-${index}`} entry={entry} />
            ))}
          </MenuPopup>
        </Menu.Root>
      )}
    </div>
  );
}
