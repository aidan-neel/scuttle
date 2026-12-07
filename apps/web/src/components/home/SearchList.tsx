import { Combobox } from "@base-ui/react/combobox";
import {
  Check as CheckIcon,
  GitBranch as GitBranchIcon,
  Search as SearchIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import type { GitBranchInfo } from "@scuttle/contracts";
import { useRef, useState } from "react";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";

interface SearchListProps {
  readonly items: ReadonlyArray<string>;
  readonly value: string | null;
  readonly onValueChange: (value: string) => void;
  readonly onPicked: () => void;
  readonly label: string;
  readonly noun: string;
  readonly placeholder: string;
  readonly icon: UiIcon;
  readonly itemLabel?: (value: string) => string;
  readonly itemTitle?: (value: string) => string;
  readonly badge?: (value: string) => string | null;
  readonly disabled?: boolean;
}

/** A search field over a pickable list; its parent pads it by `p-1`, which the field bleeds through. */
export function SearchList({
  items,
  value,
  onValueChange,
  onPicked,
  label,
  noun,
  placeholder,
  icon,
  itemLabel = (item) => item,
  itemTitle = itemLabel,
  badge = () => null,
  disabled = false,
}: SearchListProps) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <Combobox.Root
      inline
      open
      autoHighlight
      items={items}
      value={value}
      inputValue={query}
      onInputValueChange={setQuery}
      itemToStringLabel={itemLabel}
      disabled={disabled}
      onValueChange={(next: string | null) => {
        if (next === null) return;
        if (next !== value) onValueChange(next);
        onPicked();
      }}
    >
      <div className="-mx-1 mb-1 flex h-9 shrink-0 items-center gap-2 border-b border-edge pr-3 pl-3 first:-mt-1">
        <Icon icon={SearchIcon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
        <Combobox.Input
          ref={inputRef}
          aria-label={`Search ${noun}`}
          placeholder={placeholder}
          className="h-full min-w-0 flex-1 bg-transparent text-label text-fg outline-none placeholder:text-fg-muted"
        />
        {query === "" ? (
          <span className="shrink-0 rounded-chip bg-(--wash) px-1.5 text-[0.6875rem] leading-[1.125rem] text-fg-muted tabular-nums">
            {items.length}
          </span>
        ) : (
          <button
            type="button"
            tabIndex={-1}
            aria-label="Clear search"
            onClick={() => {
              setQuery("");
              inputRef.current?.focus();
            }}
            className="-mr-0.5 flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-chip text-fg-muted outline-none transition-colors duration-(--dur-hover) hover:bg-(--wash) hover:text-fg"
          >
            <Icon icon={XIcon} className="size-3.5" />
          </button>
        )}
      </div>
      <Combobox.Empty>
        <p className="flex justify-center gap-1 px-2 py-5 text-label text-fg-muted">
          No {noun} match <span className="max-w-[12rem] truncate text-fg">“{query.trim()}”</span>
        </p>
      </Combobox.Empty>
      <Combobox.List
        aria-label={label}
        className="max-h-[min(14rem,calc(var(--available-height,100dvh)-9rem))] min-h-0 scroll-py-1 overflow-y-auto overscroll-contain empty:hidden"
      >
        {(item: string) => (
          <SearchListRow
            key={item}
            item={item}
            icon={icon}
            label={itemLabel(item)}
            title={itemTitle(item)}
            badge={badge(item)}
          />
        )}
      </Combobox.List>
    </Combobox.Root>
  );
}

function SearchListRow({
  item,
  icon,
  label,
  title,
  badge,
}: {
  readonly item: string;
  readonly icon: UiIcon;
  readonly label: string;
  readonly title: string;
  readonly badge: string | null;
}) {
  return (
    <Combobox.Item
      value={item}
      className="group/row flex h-7 cursor-pointer items-center gap-2 rounded-chip px-2 text-fg-secondary outline-none select-none transition-colors duration-(--dur-hover) data-highlighted:bg-(--wash) data-highlighted:text-fg data-selected:text-fg"
    >
      <Icon
        icon={icon}
        className="size-[0.9375rem] shrink-0 text-fg-faint group-data-highlighted/row:text-fg-muted group-data-selected/row:text-fg-muted"
      />
      <span title={title} className="min-w-0 flex-1 truncate text-label leading-[1.125rem]">
        {label}
      </span>
      {badge !== null && (
        <span className="shrink-0 rounded-chip px-1.5 text-[0.6875rem] leading-[1.125rem] text-fg-muted shadow-[inset_0_0_0_1px_var(--color-edge)]">
          {badge}
        </span>
      )}
      <span className="flex size-[0.9375rem] shrink-0">
        <Combobox.ItemIndicator className="flex text-fg transition-[opacity,scale] duration-150 ease-out-quint data-ending-style:scale-75 data-ending-style:opacity-0 data-starting-style:scale-75 data-starting-style:opacity-0">
          <Icon icon={CheckIcon} className="size-[0.9375rem]" />
        </Combobox.ItemIndicator>
      </span>
    </Combobox.Item>
  );
}

const branchNames = (branches: ReadonlyArray<GitBranchInfo>, value: string) =>
  branches.some((b) => b.name === value)
    ? branches.map((b) => b.name)
    : [value, ...branches.map((b) => b.name)];

interface BranchListProps {
  readonly branches: ReadonlyArray<GitBranchInfo>;
  readonly value: string;
  readonly onValueChange: (branch: string) => void;
  readonly onPicked: () => void;
  readonly placeholder: string;
  readonly disabled?: boolean;
}

export function BranchList({ branches, value, ...rest }: BranchListProps) {
  const currentName = branches.find((b) => b.isCurrent)?.name;

  return (
    <SearchList
      {...rest}
      items={branchNames(branches, value)}
      value={value}
      label="Branches"
      noun="branches"
      icon={GitBranchIcon}
      badge={(name) => (name === currentName ? "current" : null)}
    />
  );
}
