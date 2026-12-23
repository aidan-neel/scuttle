import { Pin as PinIcon, PinSolid as PinSolidIcon, Trash as TrashIcon } from "@mynaui/icons-react";
import { describeApiError } from "@scuttle/client-runtime";
import type { Agent, AgentMemory, AgentMemoryCategory } from "@scuttle/contracts";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { type ReactNode, useState } from "react";
import { ExpandableRows } from "@/components/settings/ExpandableRows.tsx";
import { SearchField } from "@/components/settings/primitives.tsx";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { formatRelativeAge } from "@/lib/format.ts";
import { cn } from "@/lib/utils";

export const MEMORY_CATEGORY_LABEL: Record<AgentMemoryCategory, string> = {
  fact: "Fact",
  decision: "Decision",
  convention: "Convention",
  context: "Context",
  issue: "Issue",
  pr: "Pull request",
};

type PendingChange =
  | { readonly kind: "pin"; readonly pinned: boolean }
  | { readonly kind: "delete" };

export const filterMemories = (memories: ReadonlyArray<AgentMemory>, query: string) => {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return memories;
  return memories.filter((memory) =>
    [memory.title, memory.content, MEMORY_CATEGORY_LABEL[memory.category]].some((text) =>
      text.toLowerCase().includes(needle),
    ),
  );
};

const orderMemories = (memories: ReadonlyArray<AgentMemory>) =>
  memories.toSorted(
    (a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt),
  );

export function AgentMemoryPanel({
  memories,
  agents = [],
  filter,
  onSetPinned,
  onDelete,
}: {
  readonly memories: ReadonlyArray<AgentMemory>;
  /** The agents whose names the rows show; empty while every row belongs to one agent. */
  readonly agents?: ReadonlyArray<Agent>;
  readonly filter?: ReactNode;
  readonly onSetPinned: (memory: AgentMemory, pinned: boolean) => Promise<unknown>;
  readonly onDelete: (memory: AgentMemory) => Promise<unknown>;
}) {
  const [query, setQuery] = useState("");
  const { visible, pending, error, track } = usePendingChanges(memories);
  const matches = filterMemories(visible, query);
  const empty = visible.length === 0;

  return (
    <>
      {(!empty || Boolean(filter)) && (
        <div className="flex items-center justify-end gap-2 px-3 py-2">
          {!empty && (
            <SearchField
              value={query}
              onChange={setQuery}
              placeholder="Search memories"
              className="min-w-0 flex-1"
            />
          )}
          {filter}
        </div>
      )}

      {error !== null && (
        <p role="alert" className="px-4 py-2 text-label text-pretty text-danger">
          {error}
        </p>
      )}

      {matches.length === 0 ? (
        <p className="px-4 pt-3 pb-5 text-body text-fg-muted">
          {empty
            ? "No memories yet. Agents save what they learn as they work."
            : `No memories match "${query.trim()}".`}
        </p>
      ) : (
        <ExpandableRows label="Memories">
          {matches.map((memory) => (
            <MemoryRow
              key={memory.id}
              memory={memory}
              agent={agents.find((agent) => agent.id === memory.agentId)}
              busy={pending.has(memory.id)}
              onSetPinned={(pinned) =>
                void track(memory, { kind: "pin", pinned }, () => onSetPinned(memory, pinned))
              }
              onDelete={() => void track(memory, { kind: "delete" }, () => onDelete(memory))}
            />
          ))}
        </ExpandableRows>
      )}
    </>
  );
}

/** Shows a pin or delete at once, and takes it back with an error if the server refuses it. */
function usePendingChanges(memories: ReadonlyArray<AgentMemory>) {
  const [pending, setPending] = useState<ReadonlyMap<string, PendingChange>>(new Map());
  const [error, setError] = useState<string | null>(null);

  const visible = orderMemories(
    memories.flatMap((memory) => {
      const change = pending.get(memory.id);
      if (change?.kind === "delete") return [];
      return change?.kind === "pin" ? [{ ...memory, pinned: change.pinned }] : [memory];
    }),
  );

  const track = async (memory: AgentMemory, change: PendingChange, run: () => Promise<unknown>) => {
    const verb = change.kind === "delete" ? "delete" : change.pinned ? "pin" : "unpin";
    setError(null);
    setPending((previous) => new Map(previous).set(memory.id, change));
    try {
      await run();
    } catch (cause) {
      setError(describeApiError(cause, `Could not ${verb} "${memory.title}".`));
    } finally {
      setPending((previous) => new Map([...previous].filter(([id]) => id !== memory.id)));
    }
  };

  return { visible, pending, error, track };
}

function MemoryRow({
  memory,
  agent,
  busy,
  onSetPinned,
  onDelete,
}: {
  readonly memory: AgentMemory;
  readonly agent: Agent | undefined;
  readonly busy: boolean;
  readonly onSetPinned: (pinned: boolean) => void;
  readonly onDelete: () => void;
}) {
  const { title, content, category, pinned, updatedAt } = memory;
  const hits = memory.hitCount ?? 0;

  return (
    <li className="group/memory flex items-start gap-3 px-4 py-2.5 transition-colors duration-(--dur-hover) hover:bg-(--wash)">
      {agent !== undefined && (
        <BotIdenticon avatar={botAvatarFor(agent)} size="row" className="mt-px" />
      )}
      <div className="min-w-0 flex-1">
        <h3 className="truncate text-body text-fg">{title}</h3>
        <p title={content} className="mt-0.5 line-clamp-2 text-label text-fg-muted">
          {content}
        </p>
        <p className="mt-1.5 flex flex-wrap gap-x-3 text-meta text-fg-muted tabular-nums">
          {agent !== undefined && <span>{agent.name}</span>}
          <span>{MEMORY_CATEGORY_LABEL[category]}</span>
          {hits > 0 && <span>Used {hits === 1 ? "once" : `${hits} times`}</span>}
          <span>{updatedText(updatedAt)}</span>
        </p>
      </div>
      <div className="-mt-0.5 -mr-1.5 flex shrink-0 items-center">
        <Button
          variant="ghost"
          size="icon"
          aria-label={`${pinned ? "Unpin" : "Pin"} ${title}`}
          aria-pressed={pinned}
          disabled={busy}
          className={cn(!pinned && REVEALED_ACTION)}
          onClick={() => onSetPinned(!pinned)}
        >
          <Icon icon={pinned ? PinSolidIcon : PinIcon} />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Delete ${title}`}
          disabled={busy}
          className={REVEALED_ACTION}
          onClick={onDelete}
        >
          <Icon icon={TrashIcon} />
        </Button>
      </div>
    </li>
  );
}

const REVEALED_ACTION =
  "opacity-0 group-focus-within/memory:opacity-100 group-hover/memory:opacity-100 pointer-coarse:opacity-100";

const updatedText = (updatedAt: string) => {
  const age = formatRelativeAge(updatedAt);
  return age === "now" ? "Updated now" : `Updated ${age} ago`;
};
