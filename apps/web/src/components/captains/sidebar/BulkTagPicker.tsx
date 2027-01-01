import { Popover } from "@base-ui/react/popover";
import { Check, Plus, Tag } from "@mynaui/icons-react";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { POPUP_SURFACE_CLASS } from "@/components/ui/popupSurface.ts";
import { cn } from "@/lib/utils";

export function BulkTagPicker({
  tags,
  applied,
  disabled,
  onToggle,
}: {
  readonly tags: ReadonlyArray<string>;
  /** Tags every selected thread already has. */
  readonly applied: ReadonlySet<string>;
  readonly disabled: boolean;
  readonly onToggle: (tag: string, remove: boolean) => void;
}) {
  const [draft, setDraft] = useState("");
  const name = draft.trim();

  const add = () => {
    if (name === "") return;
    setDraft("");
    if (!applied.has(name)) onToggle(name, false);
  };

  return (
    <Popover.Root onOpenChange={(open) => !open && setDraft("")}>
      <Popover.Trigger
        render={
          <Button variant="ghost" size="icon" aria-label="Tags" disabled={disabled}>
            <Icon icon={Tag} />
          </Button>
        }
      />
      <Popover.Portal>
        <Popover.Positioner side="top" align="start" sideOffset={8} className="z-50 outline-none">
          <Popover.Popup aria-label="Tags" className={cn(POPUP_SURFACE_CLASS, "w-56 p-1")}>
            <div className="flex h-8 items-center rounded-control bg-(--wash) pr-1">
              <input
                type="text"
                value={draft}
                maxLength={40}
                aria-label="Tag name"
                placeholder="New tag"
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                  event.preventDefault();
                  add();
                }}
                className="h-full min-w-0 flex-1 bg-transparent px-2 text-label text-fg outline-none placeholder:text-fg-faint"
              />
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Add tag"
                disabled={name === "" || disabled}
                onClick={add}
              >
                <Icon icon={Plus} />
              </Button>
            </div>
            {tags.length > 0 && (
              <ul className="mt-1 max-h-56 overflow-y-auto">
                {tags.map((tag) => {
                  const on = applied.has(tag);
                  return (
                    <li key={tag}>
                      <button
                        type="button"
                        tabIndex={0}
                        aria-pressed={on}
                        disabled={disabled}
                        onClick={() => onToggle(tag, on)}
                        className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-control px-2 text-left text-label text-fg outline-none transition-[background-color] duration-(--dur-hover) ease-hover hover:bg-(--wash) focus-visible:shadow-focus"
                      >
                        <span className="min-w-0 flex-1 truncate">{tag}</span>
                        {on && <Icon icon={Check} className="size-[0.9375rem] shrink-0" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
