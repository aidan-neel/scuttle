import {
  Pin as PinIcon,
  PinSolid as PinSolidIcon,
  Search as SearchIcon,
  Trash as TrashIcon,
} from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { AgentMemory } from "@scuttle/contracts";
import { useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { formatRelativeAge } from "@/lib/format.ts";
import { cn } from "@/lib/utils";

type PendingChange =
  | { readonly kind: "pin"; readonly pinned: boolean }
  | { readonly kind: "delete" };

export interface AgentMemoryPanelProps {
  readonly memories: ReadonlyArray<AgentMemory>;
  readonly onSetPinned: (memory: AgentMemory, pinned: boolean) => Promise<unknown>;
  readonly onDelete: (memory: AgentMemory) => Promise<unknown>;
  readonly agentNames?: Readonly<Record<string, string>> | undefined;
  readonly emptyMessage?: string | undefined;
}

export const memoryCountLabel = (count: number) => `${count} memor${count === 1 ? "y" : "ies"}`;

export const filterMemories = (memories: ReadonlyArray<AgentMemory>, query: string) => {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return memories;
  return memories.filter((memory) =>
    [memory.title, memory.content, memory.category].some((text) =>
      text.toLowerCase().includes(needle),
    ),
  );
};

export const orderMemories = (memories: ReadonlyArray<AgentMemory>) =>
  memories.toSorted(
    (a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt),
  );

const memoryMeta = (memory: AgentMemory) => {
  const hits = memory.hitCount ?? 0;
  const age = formatRelativeAge(memory.updatedAt);
  return [
    hits === 1 ? "1 hit" : `${hits} hits`,
    age === "now" ? "updated now" : `updated ${age} ago`,
  ].join(" · ");
};

export function AgentMemoryPanel({
  memories,
  onSetPinned,
  onDelete,
  agentNames,
  emptyMessage = "No memories yet. This agent saves what it learns as it works.",
}: AgentMemoryPanelProps) {
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState<ReadonlyMap<string, PendingChange>>(new Map());
  const [error, setError] = useState<string | null>(null);

  const visible = orderMemories(
    memories.flatMap((memory) => {
      const change = pending.get(memory.id);
      if (change?.kind === "delete") return [];
      return change?.kind === "pin" ? [{ ...memory, pinned: change.pinned }] : [memory];
    }),
  );
  const matches = filterMemories(visible, query);

  const track = async (memory: AgentMemory, change: PendingChange, run: () => Promise<unknown>) => {
    const verb = change.kind === "delete" ? "delete" : change.pinned ? "pin" : "unpin";
    setError(null);
    setPending((prev) => new Map(prev).set(memory.id, change));
    try {
      await run();
    } catch (cause) {
      setError(describeApiError(cause, `Could not ${verb} "${memory.title}".`));
    } finally {
      setPending((prev) => {
        const next = new Map(prev);
        next.delete(memory.id);
        return next;
      });
    }
  };

  if (visible.length === 0) {
    return <p className="px-1 py-3 text-label text-fg-muted">{emptyMessage}</p>;
  }

  return (
    <div className="flex flex-col gap-2 pb-2">
      <label className="flex h-7 items-center gap-1.5 rounded-control bg-chrome px-2 shadow-raised focus-within:shadow-focus">
        <Icon icon={SearchIcon} className="size-3.5 text-fg-faint" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.preventDefault();
          }}
          placeholder={`Search ${memoryCountLabel(visible.length)}`}
          aria-label="Search memories"
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-label text-fg outline-none placeholder:text-fg-faint"
        />
      </label>

      {error !== null && (
        <p role="alert" className="px-1 text-label text-danger">
          {error}
        </p>
      )}

      {matches.length === 0 ? (
        <p className="px-1 py-2 text-label text-fg-muted">No memories match "{query.trim()}".</p>
      ) : (
        <ul aria-label="Memories" className="flex max-h-[min(16rem,32vh)] flex-col overflow-y-auto">
          {matches.map((memory) => {
            const agentName = agentNames?.[memory.agentId];
            return (
              <li
                key={memory.id}
                className="group/memory flex items-start gap-2 rounded-control px-1 py-1.5 hover:bg-fg/3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="min-w-0 truncate text-label font-medium text-fg">
                      {memory.title}
                    </span>
                    <span className="shrink-0 rounded-chip bg-fg/6 px-1.5 text-[0.6875rem] leading-4 text-fg-muted">
                      {memory.category}
                    </span>
                    {memory.pinned && (
                      <span className="shrink-0 rounded-chip bg-fg/6 px-1.5 text-[0.6875rem] leading-4 text-fg-secondary">
                        Pinned
                      </span>
                    )}
                    {agentName !== undefined && (
                      <span className="shrink-0 rounded-chip bg-primary/12 px-1.5 text-[0.6875rem] leading-4 text-input">
                        {agentName}
                      </span>
                    )}
                  </div>
                  <p title={memory.content} className="line-clamp-2 text-label text-fg-muted">
                    {memory.content}
                  </p>
                  <p className="text-[0.6875rem] text-fg-faint tabular-nums">
                    {memoryMeta(memory)}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`${memory.pinned ? "Unpin" : "Pin"} ${memory.title}`}
                  aria-pressed={memory.pinned}
                  disabled={pending.has(memory.id)}
                  onClick={() => {
                    const pinned = !memory.pinned;
                    void track(memory, { kind: "pin", pinned }, () => onSetPinned(memory, pinned));
                  }}
                >
                  <Icon
                    icon={memory.pinned ? PinSolidIcon : PinIcon}
                    className={cn(memory.pinned && "text-fg")}
                  />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Delete ${memory.title}`}
                  disabled={pending.has(memory.id)}
                  onClick={() => void track(memory, { kind: "delete" }, () => onDelete(memory))}
                >
                  <Icon icon={TrashIcon} />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
