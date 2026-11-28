import { Add01Icon } from "@hugeicons/core-free-icons";
import type { Agent, AgentIssue, AgentIssueState } from "@scuttle/contracts";
import { memo, useRef } from "react";
import { useListWindow } from "@/components/shell/useListWindow.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils.ts";
import { hasIssueCardFooter, IssueCard } from "./IssueCard.tsx";
import { ISSUE_STATE_META } from "./issueMeta.ts";

const ISSUE_CARD_BASE_HEIGHT = 86;
const ISSUE_CARD_FOOTER_HEIGHT = 116;
const ISSUE_COLUMN_GAP = 8;

interface IssueColumnProps {
  readonly state: AgentIssueState;
  readonly items: ReadonlyArray<AgentIssue>;
  readonly agentMap: ReadonlyMap<string, Agent>;
  readonly selectedIssueId: string | null;
  readonly draggingIssueId: string | null;
  readonly isDropTarget: boolean;
  readonly onDragOver: (state: AgentIssueState) => void;
  readonly onDragLeave: (state: AgentIssueState) => void;
  readonly onDragEnd: () => void;
  readonly onDrop: (state: AgentIssueState) => void;
  readonly onCreateInColumn: (state: AgentIssueState) => void;
  readonly onSelectIssue: (issue: AgentIssue) => void;
  readonly onDragStart: (issue: AgentIssue) => void;
}

export const IssueColumn = memo(function IssueColumn({
  state,
  items,
  agentMap,
  selectedIssueId,
  draggingIssueId,
  isDropTarget,
  onDragOver,
  onDragLeave,
  onDragEnd,
  onDrop,
  onCreateInColumn,
  onSelectIssue,
  onDragStart,
}: IssueColumnProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const meta = ISSUE_STATE_META[state];
  const rowHeights = items.map((issue) =>
    hasIssueCardFooter(issue) ? ISSUE_CARD_FOOTER_HEIGHT : ISSUE_CARD_BASE_HEIGHT,
  );
  const { startIndex, endIndex, paddingTop, paddingBottom } = useListWindow({
    count: items.length,
    rowHeights,
    rowGap: ISSUE_COLUMN_GAP,
    scrollRef,
    listRef,
    overscan: 6,
    enabled: items.length > 0,
  });
  const visibleItems = items.slice(startIndex, endIndex);

  const pinnedItems: AgentIssue[] = [];
  for (const pinnedId of [selectedIssueId, draggingIssueId]) {
    if (pinnedId === null) continue;
    if (pinnedItems.some((item) => item.id === pinnedId)) continue;
    const idx = items.findIndex((item) => item.id === pinnedId);
    if (idx !== -1 && (idx < startIndex || idx >= endIndex)) {
      const item = items[idx];
      if (item !== undefined) pinnedItems.push(item);
    }
  }

  const renderCard = (issue: AgentIssue) => (
    <IssueCard
      key={issue.id}
      issue={issue}
      agent={agentMap.get(issue.agentId)}
      assigneeAgent={
        issue.assignee.kind === "agent" ? agentMap.get(issue.assignee.agentId) : undefined
      }
      selected={issue.id === selectedIssueId}
      onSelect={onSelectIssue}
      onDragStart={onDragStart}
    />
  );

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        onDragOver(state);
      }}
      onDragLeave={() => onDragLeave(state)}
      onDragEnd={onDragEnd}
      onDrop={(event) => {
        event.preventDefault();
        onDrop(state);
      }}
      className={cn(
        "flex h-full w-[19rem] shrink-0 flex-col rounded-card px-2 py-1 transition-colors",
        isDropTarget && "bg-primary/[0.06] ring-1 ring-primary/40",
      )}
    >
      <div className="mb-2 flex h-8 shrink-0 items-center gap-2 rounded-row bg-panel/70 px-2.5">
        <Icon icon={meta.icon} className={cn("size-3.5 shrink-0", meta.iconClass)} />
        <span className="text-label font-medium text-fg">{meta.label}</span>
        <span className="font-mono text-meta text-fg-muted">{items.length}</span>
        <div className="flex-1" />
        <button
          type="button"
          aria-label={`New issue in ${meta.label}`}
          onClick={() => onCreateInColumn(state)}
          className="grid size-6 cursor-pointer place-items-center rounded-chip text-fg-muted transition-colors hover:bg-(--wash) hover:text-fg"
        >
          <Icon icon={Add01Icon} className="size-3.5" />
        </button>
      </div>

      <div
        ref={scrollRef}
        className="scrollbar-none flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pb-4"
      >
        {items.length === 0 ? (
          <div className="rounded-card px-3 py-6 text-center text-meta text-fg-faint">
            No issues in {meta.label}
          </div>
        ) : (
          <div
            ref={listRef}
            style={{ paddingTop, paddingBottom }}
            className="relative flex flex-col gap-2 [contain:layout_style]"
          >
            {visibleItems.map(renderCard)}
            {pinnedItems.length > 0 && (
              <div
                aria-hidden
                className="pointer-events-none absolute top-0 left-0 size-0 overflow-hidden opacity-0"
              >
                {pinnedItems.map(renderCard)}
              </div>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={() => onCreateInColumn(state)}
          className="flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-row px-2.5 text-label text-fg-faint transition-colors hover:bg-(--wash) hover:text-fg-secondary"
        >
          <Icon icon={Add01Icon} className="size-3.5" />
          <span>New issue</span>
        </button>
      </div>
    </div>
  );
});
