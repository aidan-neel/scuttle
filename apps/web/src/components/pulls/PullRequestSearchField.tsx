import { Search as SearchIcon, X as XIcon } from "@mynaui/icons-react";
import { type KeyboardEvent, useEffect, useRef } from "react";
import { Icon } from "@/components/ui/Icon.tsx";
import { isBareSlash, isEditableElement } from "@/lib/globalShortcuts.ts";
import { cn } from "@/lib/utils.ts";

export function PullRequestSearchField({
  value,
  onChange,
  className,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly className?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || !isBareSlash(event)) return;
      if (isEditableElement(event.target)) return;
      if (document.querySelector('[role="dialog"]') !== null) return;

      event.preventDefault();
      inputRef.current?.focus();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const clear = () => {
    onChange("");
    inputRef.current?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Escape") return;

    event.preventDefault();
    if (value.length > 0) clear();
    else event.currentTarget.blur();
  };

  return (
    <label
      className={cn(
        "group desktop-no-drag flex h-7 min-w-0 cursor-text items-center gap-1.5 rounded-control border border-edge bg-panel px-2 transition-colors duration-(--dur-hover) ease-hover hover:border-edge-strong focus-within:border-edge-strong focus-within:shadow-focus",
        className,
      )}
    >
      <Icon icon={SearchIcon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder="Search PRs…"
        aria-label="Search pull requests"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        className="min-w-0 flex-1 bg-transparent text-label text-fg outline-none placeholder:text-fg-faint"
      />
      {value.length > 0 ? (
        <button
          type="button"
          tabIndex={0}
          aria-label="Clear search"
          onClick={clear}
          className="flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-chip text-fg-muted outline-none hover:text-fg focus-visible:shadow-focus"
        >
          <Icon icon={XIcon} className="size-[0.8125rem]" />
        </button>
      ) : (
        <kbd
          aria-hidden
          className="shrink-0 rounded-chip bg-fg/6 group-focus-within:hidden px-1.5 font-mono text-[0.6875rem] leading-4 text-fg-faint"
        >
          /
        </kbd>
      )}
    </label>
  );
}
