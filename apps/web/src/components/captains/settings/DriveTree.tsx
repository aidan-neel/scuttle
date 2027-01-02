import type { DriveEntry } from "@scuttle/contracts";
import {
  ChevronDown as ChevronDownIcon,
  ChevronRight as ChevronRightIcon,
  FileText as FileTextIcon,
  Folder as FolderIcon,
} from "@mynaui/icons-react";
import { type KeyboardEvent, useState } from "react";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import { type DriveRow, driveRows, newDrivePath } from "./driveModel.ts";

const ROW = "flex h-7 w-full shrink-0 items-center gap-[0.4375rem] rounded-row pr-2.25";
const INDENT_PX = 16;
const ROW_INSET_PX = 8;

interface DriveTreeProps {
  readonly entries: ReadonlyArray<DriveEntry>;
  readonly path: string | null;
  readonly query: string;
  readonly adding: boolean;
  readonly onSelect: (path: string) => void;
  readonly onAdd: (path: string) => void;
  readonly onCancelAdd: () => void;
}

export function DriveTree({
  entries,
  path,
  query,
  adding,
  onSelect,
  onAdd,
  onCancelAdd,
}: DriveTreeProps) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set(["skills"]));
  const rows = driveRows(entries, closed, query);

  const activate = (row: DriveRow) => {
    if (row.kind === "file") return onSelect(row.path);
    const next = new Set(closed);
    if (!next.delete(row.path)) next.add(row.path);
    setClosed(next);
  };

  return (
    <nav
      aria-label="Files"
      className="flex w-55 shrink-0 flex-col gap-px overflow-y-auto overscroll-contain pt-1 pr-2 pb-2 pl-2.5 @max-[37rem]/pane:max-h-[min(10rem,38%)] @max-[37rem]/pane:w-full"
    >
      {adding && <NewFileRow entries={entries} onAdd={onAdd} onCancel={onCancelAdd} />}
      {rows.length === 0 && !adding && (
        <p className="px-2 py-1.5 text-label text-fg-muted">
          {query === "" ? "No files yet" : "No matches"}
        </p>
      )}
      {rows.map((row) => (
        <TreeRow
          key={row.path}
          row={row}
          selected={row.path === path}
          onClick={() => activate(row)}
        />
      ))}
    </nav>
  );
}

function TreeRow({
  row,
  selected,
  onClick,
}: {
  readonly row: DriveRow;
  readonly selected: boolean;
  readonly onClick: () => void;
}) {
  const folder = row.kind === "dir";
  return (
    <button
      type="button"
      tabIndex={0}
      title={row.path}
      onClick={onClick}
      {...(folder ? { "aria-expanded": row.open } : {})}
      {...(selected ? { "aria-current": "true" as const } : {})}
      style={{ paddingLeft: ROW_INSET_PX + row.depth * INDENT_PX }}
      className={cn(
        ROW,
        "type-mono-label cursor-pointer text-left outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
        selected
          ? "bg-selected font-medium text-fg"
          : "text-fg-secondary hover:bg-(--wash) hover:text-fg",
      )}
    >
      <span className="grid w-3.25 shrink-0 place-items-center">
        {folder && (
          <Icon
            icon={row.open ? ChevronDownIcon : ChevronRightIcon}
            className="size-3.25 text-fg-muted"
          />
        )}
      </span>
      <Icon icon={folder ? FolderIcon : FileTextIcon} className="size-3.75 shrink-0" />
      <span className="min-w-0 flex-1 truncate">
        {row.name}
        {folder && "/"}
      </span>
      {folder && !row.open && (
        <span className="font-sans text-meta text-fg-faint tabular-nums">{row.fileCount}</span>
      )}
    </button>
  );
}

export function NewFileRow({
  entries,
  onAdd,
  onCancel,
}: {
  readonly entries: ReadonlyArray<DriveEntry>;
  readonly onAdd: (path: string) => void;
  readonly onCancel: () => void;
}) {
  const [text, setText] = useState("");
  const path = newDrivePath(text, entries);
  const invalid = text.trim() !== "" && path === null;

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    }
    if (event.key === "Enter" && path !== null) onAdd(path);
  };

  return (
    <div className={cn(ROW, "bg-fg/5 pl-7 focus-within:shadow-focus")}>
      <Icon icon={FileTextIcon} className="size-3.75 shrink-0 text-fg-muted" />
      <input
        autoFocus
        aria-label="File name"
        aria-invalid={invalid}
        placeholder="pages/new.md"
        autoComplete="off"
        spellCheck={false}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={onCancel}
        className={cn(
          "type-mono-label min-w-0 flex-1 bg-transparent outline-none placeholder:text-fg-faint",
          invalid ? "text-danger" : "text-fg",
        )}
      />
    </div>
  );
}
