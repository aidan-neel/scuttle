import { ChevronDown as ChevronDownIcon, Folder as FolderIcon } from "@mynaui/icons-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";

export function MoveFolderRow({
  targetName,
  local,
  value,
  invalid,
  edited,
  disabled,
  onChange,
  onReset,
}: {
  readonly targetName: string;
  readonly local: boolean;
  readonly value: string;
  readonly invalid: boolean;
  readonly edited: boolean;
  readonly disabled: boolean;
  readonly onChange: (value: string) => void;
  readonly onReset: () => void;
}) {
  const panelId = useId();
  const errorId = useId();
  const [open, setOpen] = useState(false);
  const expanded = open || invalid;
  const preview = value.trim();

  return (
    <div className="flex flex-col">
      <div className="flex h-9 items-center gap-2.5 pr-1 pl-4">
        <Icon icon={FolderIcon} className="size-4 shrink-0 text-fg-muted" />
        <span className="shrink-0 text-label text-fg-muted">Folder</span>
        <span
          title={preview === "" ? undefined : preview}
          className={cn(
            "min-w-0 flex-1 truncate text-label",
            preview === "" ? "text-fg-faint" : "font-mono text-fg-secondary",
          )}
        >
          {preview === "" ? "Project folder" : preview}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={expanded}
          aria-controls={panelId}
          disabled={disabled}
          onClick={() => setOpen(!expanded)}
        >
          Change
          <Icon
            icon={ChevronDownIcon}
            className={cn(
              "size-3.5 transition-transform duration-(--dur-hover) ease-hover",
              expanded && "rotate-180",
            )}
          />
        </Button>
      </div>

      {expanded && (
        <div id={panelId} className="flex flex-col gap-1.5 pt-1 pl-1">
          <div className="flex items-center gap-1.5">
            <input
              autoFocus
              value={value}
              onChange={(event) => onChange(event.target.value)}
              aria-label={`Folder on ${targetName}`}
              aria-invalid={invalid}
              aria-describedby={invalid ? errorId : undefined}
              placeholder={local ? "Use the project folder here" : "/home/user/repo"}
              spellCheck={false}
              autoComplete="off"
              disabled={disabled}
              className={cn(
                "h-8 min-w-0 flex-1 rounded-control bg-fg/4 px-2.5 font-mono text-label text-fg outline-none transition-shadow duration-(--dur-hover) placeholder:font-sans placeholder:text-fg-faint focus-visible:shadow-focus",
                invalid && "shadow-[inset_0_0_0_1px_var(--color-danger)]",
              )}
            />
            {edited && (
              <Button
                type="button"
                variant="ghost"
                size="dialog"
                disabled={disabled}
                onClick={onReset}
              >
                Reset
              </Button>
            )}
          </div>
          {invalid && (
            <p id={errorId} className="px-3 text-meta text-danger">
              Enter an absolute path, such as /home/you/repo or ~/repo.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
