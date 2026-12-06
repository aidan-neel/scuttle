import { Search as SearchIcon, X as XIcon } from "@mynaui/icons-react";
import { Icon } from "@/components/ui/Icon.tsx";

export function IssueSearchField({
  value,
  onChange,
  onClose,
  label = "Search issues",
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onClose: () => void;
  readonly label?: string;
}) {
  return (
    <div className="desktop-no-drag flex h-7 items-center gap-1.5 rounded-control border border-edge-strong bg-panel px-2">
      <Icon icon={SearchIcon} className="size-[0.9375rem] text-fg-muted" />
      <input
        type="text"
        autoFocus
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
        }}
        placeholder={`${label}…`}
        aria-label={label}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        className="w-44 bg-transparent text-label text-fg outline-none placeholder:text-fg-faint"
      />
      <button
        type="button"
        tabIndex={0}
        aria-label="Clear search"
        onClick={onClose}
        className="rounded-chip text-fg-muted outline-none hover:text-fg focus-visible:shadow-focus"
      >
        <Icon icon={XIcon} className="size-[0.8125rem]" />
      </button>
    </div>
  );
}
