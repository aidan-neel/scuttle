import { Folder as FolderIcon } from "@mynaui/icons-react";
import { useRef, useState } from "react";
import { Icon } from "@/components/ui/Icon.tsx";

/** Enter or leaving the field saves, and Escape leaves the name alone. */
export function FolderNameField({
  initialName,
  onSave,
  onClose,
}: {
  readonly initialName: string;
  readonly onSave: (name: string) => void;
  readonly onClose: () => void;
}) {
  const [name, setName] = useState(initialName);
  const closed = useRef(false);

  const close = (save: boolean) => {
    if (closed.current) return;
    closed.current = true;
    const next = name.trim();
    if (save && next !== "" && next !== initialName) onSave(next);
    onClose();
  };

  return (
    <div className="flex h-7 items-center gap-2 rounded-row bg-(--wash-strong) px-2">
      <span className="grid w-[1.125rem] shrink-0 place-items-center">
        <Icon icon={FolderIcon} className="size-4 text-fg-muted" />
      </span>
      <input
        autoFocus
        type="text"
        value={name}
        maxLength={80}
        aria-label="Folder name"
        placeholder="Folder name"
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setName(event.target.value)}
        onBlur={() => close(true)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key !== "Enter" && event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          close(event.key === "Enter");
        }}
        className="h-full min-w-0 flex-1 bg-transparent text-label text-fg outline-none placeholder:text-fg-faint"
      />
    </div>
  );
}
