import { Popover } from "@base-ui/react/popover";
import { Plus as PlusIcon, Tag as TagIcon, X as XIcon } from "@mynaui/icons-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils.ts";
import { PROPERTY_PILL_CLASS, POPOVER_CLASS } from "./issuePickerStyles.ts";

export function IssueLabelsPicker({
  labels,
  onChange,
  className = PROPERTY_PILL_CLASS,
  trigger,
}: {
  readonly labels: ReadonlyArray<string>;
  readonly onChange: (labels: ReadonlyArray<string>) => void;
  readonly className?: string;
  readonly trigger?: { readonly label: string; readonly content: ReactNode };
}) {
  const [draft, setDraft] = useState("");

  const addDraft = () => {
    const incoming = draft
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item.length > 0 && !labels.includes(item));
    setDraft("");
    if (incoming.length > 0) onChange([...labels, ...incoming]);
  };

  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label={
          trigger?.label ?? (labels.length === 0 ? "Labels" : `Labels, ${labels.join(", ")}`)
        }
        className={cn(className, "max-w-56", labels.length > 0 ? "text-fg" : "text-fg-muted")}
      >
        {trigger?.content ?? <LabelsSummary labels={labels} />}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          side="bottom"
          align="start"
          sideOffset={6}
          className="z-60 outline-none"
        >
          <Popover.Popup aria-label="Labels" className={cn(POPOVER_CLASS, "w-64 space-y-2")}>
            <div className="flex h-8 items-center rounded-control bg-fg/6 shadow-raised pr-1 transition-colors duration-(--dur-hover) ease-hover focus-within:bg-fg/9">
              <input
                type="text"
                autoFocus
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  addDraft();
                }}
                placeholder="Add label"
                aria-label="Label name"
                className="h-full min-w-0 flex-1 bg-transparent px-2 text-label text-fg outline-none placeholder:text-fg-faint"
              />
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Add label"
                disabled={draft.trim().length === 0}
                onClick={addDraft}
              >
                <Icon icon={PlusIcon} />
              </Button>
            </div>
            {labels.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {labels.map((label) => (
                  <LabelChip
                    key={label}
                    label={label}
                    onRemove={() => onChange(labels.filter((item) => item !== label))}
                  />
                ))}
              </div>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function LabelsSummary({ labels }: { readonly labels: ReadonlyArray<string> }) {
  return (
    <>
      <Icon icon={TagIcon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
      <span className="min-w-0 truncate">{labels[0] ?? "Labels"}</span>
      {labels.length > 1 && <span className="shrink-0 text-fg-muted">+{labels.length - 1}</span>}
    </>
  );
}

function LabelChip({ label, onRemove }: { readonly label: string; readonly onRemove: () => void }) {
  return (
    <span className="inline-flex h-6 max-w-full items-center rounded-chip bg-fg/6 pl-2 text-meta text-fg-secondary">
      <span className="min-w-0 truncate">{label}</span>
      <button
        type="button"
        tabIndex={0}
        aria-label={`Remove ${label}`}
        onClick={onRemove}
        className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-chip text-fg-muted outline-none transition-colors duration-(--dur-hover) ease-hover hover:text-fg focus-visible:shadow-focus"
      >
        <Icon icon={XIcon} className="size-[0.6875rem]" />
      </button>
    </span>
  );
}
