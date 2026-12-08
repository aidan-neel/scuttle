import { Plus as PlusIcon } from "@mynaui/icons-react";
import type { Agent, AgentIssue, AgentIssueState } from "@scuttle/contracts";
import { memo, useEffect, useRef } from "react";
import { Skeleton } from "skullet/react";
import { useListWindow } from "@/components/shell/useListWindow.ts";
import { Icon } from "@/components/ui/Icon.tsx";
import { SkulletSampleMarker } from "@/components/ui/SkeletonSamples.tsx";
import { remToPx } from "@/lib/uiScale.ts";
import { useSlowLoading } from "@/lib/useSlowLoading.ts";
import { cn } from "@/lib/utils.ts";
import {
  hasIssueCardFooter,
  ISSUE_CARD_BASE_REM,
  ISSUE_CARD_FOOTER_REM,
  IssueCard,
} from "./IssueCard.tsx";
import { IssueCardContextMenu } from "./IssueCardContextMenu.tsx";
import { ISSUE_STATE_META } from "./issueMeta.ts";
import { revealColumn, rowScrollTarget } from "./issueSheetModel.ts";

const ISSUE_COLUMN_GAP_REM = 0.5;

const SAMPLE_ISSUE_CARDS = [
  { key: "ISS-18", title: "Wire optimistic Skullet loading across workspace views", age: "2h" },
  { key: "ISS-14", title: "Cache search queries for instant repeat lookups", age: "6h" },
] as const;

interface IssueColumnProps {
  readonly state: AgentIssueState;
  readonly items: ReadonlyArray<AgentIssue>;
  readonly loading?: boolean;
  readonly agentMap: ReadonlyMap<string, Agent>;
  readonly selectedIssueId: string | null;
  readonly draggingIssueId: string | null;
  readonly isDropTarget: boolean;
  readonly onDragOver: (state: AgentIssueState) => void;
  readonly onDragLeave: (state: AgentIssueState) => void;
  readonly onDragEnd: () => void;
  readonly onDrop: (state: AgentIssueState) => void;
  readonly onCreateInColumn: (state: AgentIssueState, opener: HTMLElement) => void;
  readonly onSelectIssue: (issue: AgentIssue) => void;
  readonly onDragStart: (issue: AgentIssue) => void;
}

export const IssueColumn = memo(function IssueColumn({
  state,
  items,
  loading = false,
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
  const showSkeleton = useSlowLoading(loading);
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const meta = ISSUE_STATE_META[state];
  const baseHeight = remToPx(ISSUE_CARD_BASE_REM);
  const footerHeight = remToPx(ISSUE_CARD_FOOTER_REM);
  const rowGap = remToPx(ISSUE_COLUMN_GAP_REM);
  const rowHeights = items.map((issue) => (hasIssueCardFooter(issue) ? footerHeight : baseHeight));
  const { startIndex, endIndex, paddingTop, paddingBottom } = useListWindow({
    count: items.length,
    rowHeights,
    rowGap,
    scrollRef,
    listRef,
    overscan: 6,
    enabled: items.length > 0,
  });
  const visibleItems = items.slice(startIndex, endIndex);

  useEffect(() => {
    const scroller = scrollRef.current;
    const root = rootRef.current;
    const index = items.findIndex((item) => item.id === selectedIssueId);
    if (index === -1 || scroller === null || root === null) return;
    const listTop = listRef.current?.offsetTop ?? 0;
    const top = rowScrollTarget({
      rowHeights,
      gap: rowGap,
      index,
      scrollTop: scroller.scrollTop - listTop,
      viewportHeight: scroller.clientHeight,
    });
    if (top !== null) scroller.scrollTop = top + listTop;
    const board = root.closest<HTMLElement>("[data-issue-board]");
    if (board === null) return;

    const reveal = () => {
      const sheet = document.querySelector("[data-issue-sheet]");
      const delta = revealColumn(
        root.getBoundingClientRect(),
        board.getBoundingClientRect(),
        sheet?.getBoundingClientRect() ?? null,
      );
      if (delta !== 0) board.scrollBy({ left: delta });
    };

    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(board);
    return () => observer.disconnect();
  }, [selectedIssueId]);

  let pinnedDragItem: AgentIssue | null = null;
  if (draggingIssueId !== null) {
    const idx = items.findIndex((item) => item.id === draggingIssueId);
    if (idx !== -1 && (idx < startIndex || idx >= endIndex)) {
      pinnedDragItem = items[idx] ?? null;
    }
  }

  const renderCard = (issue: AgentIssue) => (
    <IssueCardContextMenu key={issue.id} issue={issue} onOpen={onSelectIssue}>
      <IssueCard
        issue={issue}
        agent={agentMap.get(issue.agentId)}
        assigneeAgent={
          issue.assignee.kind === "agent" ? agentMap.get(issue.assignee.agentId) : undefined
        }
        selected={issue.id === selectedIssueId}
        onSelect={onSelectIssue}
        onDragStart={onDragStart}
      />
    </IssueCardContextMenu>
  );

  return (
    <div
      ref={rootRef}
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
        <Icon icon={meta.icon} className={cn("size-[0.9375rem] shrink-0", meta.iconClass)} />
        <span className="text-label font-medium text-fg">{meta.label}</span>
        <span className="font-mono text-meta text-fg-muted">{items.length}</span>
        <div className="flex-1" />
        <button
          type="button"
          tabIndex={0}
          aria-label={`New issue in ${meta.label}`}
          onClick={(event) => onCreateInColumn(state, event.currentTarget)}
          className="grid size-6 cursor-pointer place-items-center rounded-chip text-fg-muted outline-none transition-colors hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus"
        >
          <Icon icon={PlusIcon} className="size-[0.9375rem]" />
        </button>
      </div>

      <div
        ref={scrollRef}
        className="scrollbar-none flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pb-4"
      >
        <Skeleton loading={showSkeleton} label={`Loading ${meta.label} issues`}>
          {showSkeleton ? (
            <div className="flex flex-col gap-2">
              <SkulletSampleMarker />
              {SAMPLE_ISSUE_CARDS.map((card) => (
                <div
                  key={card.key}
                  className="flex flex-col gap-2 rounded-card bg-panel p-3 shadow-raised"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-meta text-fg-muted">{card.key}</span>
                    <span className="text-meta text-fg-faint tabular-nums">{card.age}</span>
                  </div>
                  <p className="line-clamp-2 text-label font-medium text-fg">{card.title}</p>
                  <div className="flex items-center gap-1.5">
                    <span skullet-block="" className="size-4 rounded-[0.25rem]" />
                    <span className="text-meta text-fg-muted">Architect</span>
                  </div>
                </div>
              ))}
            </div>
          ) : loading ? null : items.length === 0 ? (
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
              {pinnedDragItem !== null && (
                <div
                  aria-hidden
                  inert
                  className="pointer-events-none absolute top-0 left-0 size-0 overflow-hidden opacity-0"
                >
                  {renderCard(pinnedDragItem)}
                </div>
              )}
            </div>
          )}
        </Skeleton>

        <button
          type="button"
          tabIndex={0}
          onClick={(event) => onCreateInColumn(state, event.currentTarget)}
          className="flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-row px-2.5 text-label text-fg-faint outline-none transition-colors hover:bg-(--wash) hover:text-fg-secondary focus-visible:shadow-focus"
        >
          <Icon icon={PlusIcon} className="size-[0.9375rem]" />
          <span>New issue</span>
        </button>
      </div>
    </div>
  );
});
