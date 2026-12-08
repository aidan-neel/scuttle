import {
  Check as CheckIcon,
  Folder as FolderIcon,
  GitBranch as GitBranchIcon,
  Monitor as MonitorIcon,
  Plus as PlusIcon,
  Search as SearchIcon,
  X as XIcon,
} from "@mynaui/icons-react";
import { type ReactNode, type Ref, useId } from "react";
import { Icon, type UiIcon } from "@/components/ui/Icon.tsx";
import { SegmentedControl } from "@/components/ui/SegmentedControl.tsx";
import { cn } from "@/lib/utils";
import type { LocationTab } from "./locationSwitcherModel.ts";

const ROW_CLASS =
  "flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-row px-2 text-left text-label text-fg outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-(--wash) focus-visible:bg-(--wash) disabled:cursor-default disabled:hover:bg-transparent";

export function Kbd({ children }: { readonly children: string }) {
  return (
    <kbd className="inline-grid h-[1.125rem] min-w-[1.125rem] shrink-0 place-items-center rounded-[0.25rem] bg-(--wash) px-1 font-mono text-[0.65625rem] leading-none text-fg-muted shadow-[inset_0_0_0_1px_var(--color-edge)]">
      {children}
    </kbd>
  );
}

export function Tag({
  tone = "muted",
  title,
  children,
}: {
  readonly tone?: "warning" | "muted";
  readonly title?: string;
  readonly children: ReactNode;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex h-[1.125rem] shrink-0 items-center rounded-chip px-1.5 text-[0.6875rem] leading-none font-medium whitespace-nowrap",
        tone === "warning" ? "bg-warning/12 text-warning" : "text-fg-muted",
      )}
    >
      {children}
    </span>
  );
}

export function ThreadsTag({ titles }: { readonly titles: ReadonlyArray<string> }) {
  const count = titles.length === 1 ? "1 thread" : `${titles.length} threads`;
  return <Tag title={`Used by ${titles.map((title) => `“${title}”`).join(", ")}`}>{count}</Tag>;
}

export function LocationTabs({
  tab,
  worktreeCount,
  onTabChange,
}: {
  readonly tab: LocationTab;
  readonly worktreeCount: number | null;
  readonly onTabChange: (tab: LocationTab) => void;
}) {
  return (
    <SegmentedControl
      label="Location"
      className="h-7.5 [&_[role=radio]]:h-6.5 [&_[role=radio]]:text-label"
      value={tab}
      onValueChange={onTabChange}
      options={[
        {
          value: "local",
          label: "Local",
          hint: "Run in the project's own checkout",
          icon: <Icon icon={MonitorIcon} />,
        },
        {
          value: "worktree",
          label: "Worktree",
          hint: "Run in an isolated git worktree",
          icon: <Icon icon={FolderIcon} />,
          ...(worktreeCount === null || worktreeCount === 0 ? {} : { detail: `${worktreeCount}` }),
        },
      ]}
    />
  );
}

export function FilterField({
  query,
  placeholder,
  inputRef,
  onQueryChange,
  onClear,
  onSubmit,
  onFirstRow,
}: {
  readonly query: string;
  readonly placeholder: string;
  readonly inputRef: Ref<HTMLInputElement>;
  readonly onQueryChange: (query: string) => void;
  readonly onClear: () => void;
  readonly onSubmit: () => void;
  readonly onFirstRow: () => void;
}) {
  return (
    <div className="flex h-8 items-center gap-2 rounded-control bg-(--wash) pr-1.5 pl-2.5 shadow-[inset_0_0_0_1px_var(--color-edge)] transition-shadow duration-(--dur-hover) has-[input:focus-visible]:shadow-[inset_0_0_0_1px_var(--color-edge-strong)]">
      <Icon icon={SearchIcon} className="size-3.5 shrink-0 text-fg-faint" />
      <input
        ref={inputRef}
        value={query}
        aria-label={placeholder}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        data-location-filter=""
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            onFirstRow();
          } else if (event.key === "Enter") {
            event.preventDefault();
            onSubmit();
          }
        }}
        className="h-full min-w-0 flex-1 bg-transparent text-label text-fg outline-none placeholder:text-fg-muted"
      />
      {query === "" ? (
        <Kbd>/</Kbd>
      ) : (
        <button
          type="button"
          tabIndex={-1}
          aria-label="Clear filter"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onClear}
          className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-chip text-fg-muted outline-none hover:bg-(--wash) hover:text-fg"
        >
          <Icon icon={XIcon} className="size-3.5" />
        </button>
      )}
    </div>
  );
}

export function RowSection({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id}>
      <div id={id} className="px-2 pt-2 pb-1 text-meta text-fg-faint">
        {title}
      </div>
      {children}
    </div>
  );
}

export interface SwitcherRowProps {
  readonly icon: UiIcon;
  readonly title: string;
  readonly mono?: boolean;
  readonly subtitle?: string | undefined;
  readonly subtitleMono?: boolean;
  readonly tone?: "default" | "warning";
  readonly trailing?: ReactNode;
  readonly hint?: string | undefined;
  readonly checked?: boolean;
  readonly disabled?: boolean;
  readonly label?: string | undefined;
  readonly actions?: ReactNode;
  readonly onSelect: () => void;
}

export function SwitcherRow({
  icon,
  title,
  mono = false,
  subtitle,
  subtitleMono = true,
  tone = "default",
  trailing,
  hint,
  checked = false,
  disabled = false,
  label,
  actions,
  onSelect,
}: SwitcherRowProps) {
  return (
    <div className="group/row flex min-w-0 items-center gap-0.5 rounded-row has-[[data-row-main]:hover]:bg-(--wash) has-[[data-row-main]:focus-visible]:bg-(--wash)">
      <button
        type="button"
        tabIndex={0}
        disabled={disabled}
        aria-label={label}
        aria-current={checked ? "true" : undefined}
        onClick={onSelect}
        data-roving-item=""
        data-row-main=""
        className={cn(
          ROW_CLASS,
          "hover:bg-transparent focus-visible:bg-transparent",
          subtitle === undefined ? "min-h-8" : "min-h-10 py-1",
        )}
      >
        <Icon
          icon={icon}
          className={cn(
            "size-[0.9375rem] shrink-0",
            tone === "warning" ? "text-warning" : "text-fg-muted",
            disabled && "opacity-50",
          )}
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span
            title={title}
            className={cn(
              "truncate",
              mono && "font-mono text-meta",
              disabled ? "text-fg-faint" : "text-fg",
            )}
          >
            {title}
          </span>
          {subtitle !== undefined && (
            <span
              title={subtitle}
              className={cn("truncate text-meta text-fg-faint", subtitleMono && "font-mono")}
            >
              {subtitle}
            </span>
          )}
        </span>
        {hint !== undefined && (
          <span className="hidden shrink-0 text-meta text-fg-faint group-has-[[data-row-main]:focus-visible]/row:inline group-has-[[data-row-main]:hover]/row:inline">
            {hint}
          </span>
        )}
        {trailing}
        {checked && <Icon icon={CheckIcon} className="size-3.5 shrink-0 text-fg" />}
      </button>
      {actions !== undefined && (
        <span className="hidden shrink-0 items-center gap-0.5 pr-1 group-focus-within/row:flex group-hover/row:flex">
          {actions}
        </span>
      )}
    </div>
  );
}

export function NewWorktreeFooter({
  shortcut,
  disabledReason,
  onOpen,
}: {
  readonly shortcut: string;
  readonly disabledReason: string | null;
  readonly onOpen: () => void;
}) {
  return (
    <div className="mt-1 border-t border-line pt-1">
      <button
        type="button"
        tabIndex={0}
        disabled={disabledReason !== null}
        title={disabledReason ?? undefined}
        onClick={onOpen}
        data-roving-item=""
        className={cn(ROW_CLASS, "h-8 disabled:opacity-50")}
      >
        <Icon icon={PlusIcon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
        <span className="min-w-0 flex-1 truncate">New worktree…</span>
        <Kbd>{shortcut}</Kbd>
      </button>
    </div>
  );
}

export function EmptyRows({ children }: { readonly children: ReactNode }) {
  return <p className="px-2 py-4 text-center text-label text-fg-muted">{children}</p>;
}

export function LocalBranchRow({
  name,
  holder,
  badge,
  checked,
  disabled,
  onSelect,
}: {
  readonly name: string;
  readonly holder: string | null;
  readonly badge: string | null;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onSelect: () => void;
}) {
  return (
    <SwitcherRow
      icon={GitBranchIcon}
      title={name}
      mono
      subtitle={holder === null ? undefined : `Checked out in ${holder}`}
      subtitleMono={false}
      label={holder === null ? undefined : `${name}, checked out in ${holder}`}
      checked={checked}
      disabled={disabled || holder !== null}
      trailing={holder === null && badge !== null && <Tag>{badge}</Tag>}
      onSelect={onSelect}
    />
  );
}

export function CreateWorktreeRow({
  name,
  base,
  disabled,
  onSelect,
}: {
  readonly name: string;
  readonly base: string;
  readonly disabled: boolean;
  readonly onSelect: () => void;
}) {
  return (
    <div className="pt-1">
      <SwitcherRow
        icon={PlusIcon}
        title={`Create worktree “${name}”`}
        subtitle={`from ${base}`}
        subtitleMono={false}
        label={`Create worktree ${name} from ${base}`}
        disabled={disabled}
        onSelect={onSelect}
      />
    </div>
  );
}
