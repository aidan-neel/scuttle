import { Archive, ChevronRight } from "@mynaui/icons-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";
import { ROW_LIST } from "../primitives/index.ts";
import { useSidebar } from "./sidebarContext.ts";
import type { ThreadItem } from "./sidebarModel.ts";
import { ThreadRow } from "./ThreadRow.tsx";

export const SETTLED_PAGE = 50;

export function SettledSection({
  items,
  open,
  onOpenChange,
  shown,
  onShowMore,
}: {
  readonly items: ReadonlyArray<ThreadItem>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly shown: number;
  readonly onShowMore: () => void;
}) {
  const { actions } = useSidebar();
  const [busy, setBusy] = useState(false);
  const listId = useId();

  if (items.length === 0) return null;

  const archive = async () => {
    setBusy(true);
    await actions.archiveSettled();
    setBusy(false);
  };

  return (
    <section aria-label="Settled" className="group/settled mt-2.5">
      <div className="flex h-7 items-center gap-1 pr-2">
        <button
          type="button"
          tabIndex={0}
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => onOpenChange(!open)}
          className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1 rounded-row pl-2 text-meta font-medium text-fg-faint outline-none transition-[color] duration-(--dur-hover) ease-hover hover:text-fg-secondary focus-visible:shadow-focus"
        >
          Settled
          <Icon
            icon={ChevronRight}
            className={cn(
              "size-[0.8125rem] transition-[rotate] duration-150 ease-out-quint motion-reduce:transition-none",
              open && "rotate-90",
            )}
          />
        </button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Archive settled"
          disabled={busy}
          onClick={() => void archive()}
          className={cn(
            "text-fg-muted group-focus-within/settled:opacity-100 group-hover/settled:opacity-100 pointer-coarse:opacity-100",
            !open && "opacity-0",
          )}
        >
          <Icon icon={Archive} className="size-3.5" />
        </Button>
        <span className="text-meta text-fg-faint tabular-nums">{items.length}</span>
      </div>
      {open && (
        <ul id={listId} className={ROW_LIST}>
          {items.slice(0, shown).map((item) => (
            <ThreadRow key={item.thread.id} item={item} />
          ))}
          {items.length > shown && (
            <li>
              <Button
                variant="ghost"
                onClick={onShowMore}
                className="w-full justify-start px-2 text-label text-fg-muted"
              >
                Show more
              </Button>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}
