import { Search as SearchIcon, X as XIcon } from "@mynaui/icons-react";
import { useEffect, useRef, useState } from "react";
import { isBareSlash, isEditableElement } from "@/lib/globalShortcuts.ts";
import { cn } from "@/lib/utils.ts";
import { Button } from "./Button.tsx";
import { Icon } from "./Icon.tsx";

interface ToolbarSearchProps {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
}

/** A header search button that widens into a field, and stays wide while it holds a query. */
export function ToolbarSearch({ label, value, onChange }: ToolbarSearchProps) {
  const [engaged, setEngaged] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLElement>(null);
  const returnsFocus = useRef(false);
  const open = engaged || value !== "";

  useEffect(() => {
    if (open || !returnsFocus.current) return;
    returnsFocus.current = false;
    buttonRef.current?.focus();
  }, [open]);

  useSlashKey(() => {
    setEngaged(true);
    inputRef.current?.focus();
  });

  const clear = () => {
    inputRef.current?.focus();
    onChange("");
  };

  const close = () => {
    returnsFocus.current = true;
    onChange("");
    setEngaged(false);
  };

  return (
    <div
      role="search"
      className={cn(
        "desktop-no-drag relative h-7 shrink-0 rounded-control transition-[width,background-color] duration-200 ease-out-quint motion-reduce:transition-none",
        open ? "w-52 bg-fg/6 shadow-raised focus-within:bg-fg/9" : "w-7",
      )}
    >
      {open ? (
        <>
          <span className="pointer-events-none absolute left-0 grid size-7 place-items-center text-fg-muted">
            <Icon icon={SearchIcon} className="size-[1.0625rem]" />
          </span>
          <input
            ref={inputRef}
            type="text"
            autoFocus
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onFocus={() => setEngaged(true)}
            onBlur={(event) => {
              const windowLostFocus = document.activeElement === event.currentTarget;
              if (!windowLostFocus) setEngaged(false);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              close();
            }}
            placeholder={label}
            aria-label={label}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            className="size-full rounded-control bg-transparent pr-7 pl-7 text-label text-fg outline-none placeholder:text-fg-faint"
          />
          {value !== "" && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Clear search"
              tooltip={false}
              onClick={clear}
              className="absolute top-[0.1875rem] right-[0.1875rem] text-fg-muted transition-[opacity,scale,background-color,color] starting:scale-75 starting:opacity-0"
            >
              <Icon icon={XIcon} className="size-[0.8125rem]" />
            </Button>
          )}
        </>
      ) : (
        <Button
          ref={buttonRef}
          variant="ghost"
          size="icon"
          aria-label={label}
          onClick={() => setEngaged(true)}
        >
          <Icon icon={SearchIcon} />
        </Button>
      )}
    </div>
  );
}

const useSlashKey = (onSlash: () => void) => {
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || !isBareSlash(event)) return;
      if (isEditableElement(event.target)) return;
      if (document.querySelector('[role="dialog"]') !== null) return;

      event.preventDefault();
      onSlash();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onSlash]);
};
