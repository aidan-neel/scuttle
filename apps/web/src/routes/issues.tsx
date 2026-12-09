import { Menu } from "@base-ui/react/menu";
import {
  Plus as PlusIcon,
  X as XIcon,
  Filter as FilterIcon,
  Search as SearchIcon,
  Config as ConfigIcon,
} from "@mynaui/icons-react";
import type { Agent, AgentIssue, AgentIssuePriority, AgentIssueState } from "@scuttle/contracts";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { AnimatePresence, motion } from "motion/react";
import { type ReactNode, useRef, useState } from "react";
import { botAvatarFor } from "@scuttle/shared/botAvatar";
import { IssueCardMenuProvider } from "@/components/issues/IssueCardMenuProvider.tsx";
import { IssueColumn } from "@/components/issues/IssueColumn.tsx";
import { IssueSearchField } from "@/components/issues/IssueSearchField.tsx";
import { IssueSheet } from "@/components/issues/IssueSheet.tsx";
import { issueSearchParam, resolveIssueSelection } from "@/components/issues/issueSheetModel.ts";
import { useIssueSheetMotion } from "@/components/issues/useIssueSheetMotion.ts";
import { ExpandSidebarButton } from "@/components/shell/SidebarContext.tsx";
import { handleDesktopDragDoubleClick } from "@/components/shell/WindowControls.tsx";
import {
  filterIssues,
  groupIssuesByState,
  ISSUE_PRIORITY_META,
  ISSUE_PRIORITY_ORDER,
  ISSUE_STATE_META,
  ISSUE_STATE_ORDER,
  type IssuePresetFilter,
} from "@/components/issues/issueMeta.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { preloadableLazy } from "@/components/ui/preloadableLazy.ts";
import { BotIdenticon } from "@/components/ui/BotIdenticon.tsx";
import { MENU_ITEM_CLASS, MenuGroup, MenuPopup, MenuSeparator } from "@/components/ui/Menu.tsx";
import { HorizontalSlidingIndicator } from "@/components/ui/SlidingTabIndicator.tsx";
import { useOpenerReturnFocus } from "@/lib/openerReturnFocus.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";

const LazyCreateIssueDialog = preloadableLazy(() =>
  import("@/components/issues/CreateIssueDialog.tsx").then((m) => m.CreateIssueDialog),
);

interface IssuesSearch {
  readonly issue?: string;
}

export const Route = createFileRoute("/issues")({
  validateSearch: (search: Record<string, unknown>): IssuesSearch => {
    const issue = search["issue"];
    return typeof issue === "string" && issue.length > 0 ? { issue } : {};
  },
  component: IssuesPage,
});

const PRESET_TABS: ReadonlyArray<{ readonly id: IssuePresetFilter; readonly label: string }> = [
  { id: "for_you", label: "For you" },
  { id: "assigned_to_me", label: "Assigned to me" },
  { id: "created_by_me", label: "Created by me" },
  { id: "agents", label: "Assigned to bots" },
  { id: "all", label: "All" },
];

function IssuesPage() {
  const issues = useWorkspaceSelector((s) => s.issues);
  const agents = useWorkspaceSelector((s) => s.agents);
  const workspaceLoading = useWorkspaceSelector((s) => s.loading);
  const { updateIssue } = useWorkspaceActions();
  const { issue: issueParam } = Route.useSearch();
  const navigate = useNavigate();

  const [preset, setPreset] = useState<IssuePresetFilter>("all");
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [filterAgentId, setFilterAgentId] = useState<string | null>(null);
  const [filterPriority, setFilterPriority] = useState<AgentIssuePriority | null>(null);
  const [showSecondaryColumns, setShowSecondaryColumns] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createInitialState, setCreateInitialState] = useState<AgentIssueState>("todo");
  const { rememberOpener, returnFocus } = useOpenerReturnFocus();
  const [draggingIssue, setDraggingIssue] = useState<AgentIssue | null>(null);
  const draggingIssueRef = useRef<AgentIssue | null>(null);
  const [dragOverState, setDragOverState] = useState<AgentIssueState | null>(null);
  const sheetMotion = useIssueSheetMotion();

  const agentMap = new Map<string, Agent>(agents.map((a) => [a.id, a]));

  const filtered = filterIssues(issues, {
    preset,
    query,
    agentId: filterAgentId,
    priority: filterPriority,
  });
  const grouped = groupIssuesByState(filtered);

  const visibleColumns = showSecondaryColumns
    ? ISSUE_STATE_ORDER
    : ISSUE_STATE_ORDER.filter(
        (state) => ISSUE_STATE_META[state].primaryColumn || grouped[state].length > 0,
      );

  const selection = resolveIssueSelection(
    issues,
    issueParam,
    workspaceLoading && issues.length === 0,
  );
  const selectedIssue = selection.kind === "found" ? selection.issue : null;

  const selectIssue = (next: AgentIssue | null) => {
    void navigate({
      to: "/issues",
      search: next === null ? {} : { issue: issueSearchParam(next, issues) },
      replace: true,
    });
  };

  const closeSheet = () => {
    const returnTo = selectedIssue?.id;
    selectIssue(null);
    requestAnimationFrame(() => {
      const card =
        returnTo === undefined
          ? null
          : document.querySelector<HTMLElement>(`[data-issue-card="${returnTo}"]`);
      card?.focus({ preventScroll: true });
    });
  };

  const hasActiveFilters =
    filterAgentId !== null || filterPriority !== null || query.trim().length > 0;

  const openCreateInColumn = (state: AgentIssueState, opener: HTMLElement) => {
    rememberOpener(opener);
    setCreateInitialState(state);
    setCreateOpen(true);
  };

  const handleDragStart = (issue: AgentIssue) => {
    draggingIssueRef.current = issue;
    setDraggingIssue(issue);
  };

  const handleDragOverColumn = (state: AgentIssueState) => {
    setDragOverState((prev) => (prev === state ? prev : state));
  };

  const handleDragLeaveColumn = (state: AgentIssueState) => {
    setDragOverState((prev) => (prev === state ? null : prev));
  };

  const handleDragEnd = () => {
    draggingIssueRef.current = null;
    setDraggingIssue(null);
    setDragOverState(null);
  };

  const handleDropOnColumn = (targetState: AgentIssueState) => {
    setDragOverState(null);
    const moving = draggingIssueRef.current;
    draggingIssueRef.current = null;
    setDraggingIssue(null);
    if (!moving || moving.state === targetState) return;
    void updateIssue(moving.agentId, moving.id, { state: targetState, actor: "user" });
  };

  const closeSearch = () => {
    setQuery("");
    setSearchOpen(false);
  };

  const filterAgent = filterAgentId ? agentMap.get(filterAgentId) : undefined;

  return (
    <motion.section
      style={sheetMotion.style}
      className="@container/board relative flex min-h-0 flex-1 overflow-hidden [--issue-sheet-full:calc(var(--issue-sheet-w)_+_(100cqi_-_var(--issue-sheet-w))_*_var(--issue-sheet-expand))] [--issue-sheet-w:min(36rem,max(24rem,calc(100cqi_-_21rem)))]"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <header
          onDoubleClick={handleDesktopDragDoubleClick}
          className="desktop-drag flex h-11 shrink-0 items-center gap-2 border-b border-line pr-[calc(1rem+var(--desktop-controls-inset))] pl-4 @min-[46rem]/board:pr-[calc(1rem+var(--desktop-controls-inset)*(1-var(--issue-sheet-open)))]"
        >
          <ExpandSidebarButton
            className="-mr-2"
            contentClassName="pr-2"
            buttonClassName="-mr-0.5 ml-[max(-0.375rem,calc(var(--desktop-mac-canvas-inset)-1rem))]"
          />
          <h1 className="font-display text-title font-medium tracking-tight text-fg">Issues</h1>
          <div className="flex-1" />
          {searchOpen ? (
            <IssueSearchField value={query} onChange={setQuery} onClose={closeSearch} />
          ) : (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Search issues"
              onClick={() => setSearchOpen(true)}
              className="desktop-no-drag"
            >
              <Icon icon={SearchIcon} />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            aria-label="New issue"
            onClick={(event) => openCreateInColumn("todo", event.currentTarget)}
            className="desktop-no-drag"
          >
            <Icon icon={PlusIcon} />
          </Button>
        </header>

        <div className="shrink-0 space-y-2 border-b border-line px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <div
              role="tablist"
              aria-label="Issue filters"
              className="relative flex items-center gap-0.5 rounded-control border border-edge bg-panel p-0.5"
            >
              <HorizontalSlidingIndicator
                activeKey={preset}
                className="rounded-chip bg-selected shadow-[inset_0_0_0_1px_var(--color-edge)]"
              />
              {PRESET_TABS.map((tab) => {
                const active = preset === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    tabIndex={0}
                    role="tab"
                    aria-selected={active}
                    onClick={() => setPreset(tab.id)}
                    className={cn(
                      "relative cursor-pointer rounded-chip px-2.5 py-1 text-label font-medium outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
                      active ? "text-fg" : "text-fg-muted hover:text-fg-secondary",
                    )}
                  >
                    <span className="relative z-10">{tab.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex-1" />

            <Menu.Root>
              <Menu.Trigger
                className={cn(
                  "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-control border border-edge bg-panel px-2.5 text-label text-fg-secondary outline-none hover:border-edge-strong hover:text-fg",
                  (filterAgentId !== null || filterPriority !== null) &&
                    "border-primary/40 text-fg",
                )}
              >
                <Icon icon={FilterIcon} className="size-[0.9375rem]" />
                <span>Filter</span>
              </Menu.Trigger>
              <MenuPopup label="Filter issues" align="end" className="min-w-52">
                <MenuGroup label="Bot">
                  <FilterMenuItem
                    selected={filterAgentId === null}
                    onClick={() => setFilterAgentId(null)}
                  >
                    All bots
                  </FilterMenuItem>
                  {agents.map((agent) => (
                    <FilterMenuItem
                      key={agent.id}
                      selected={filterAgentId === agent.id}
                      onClick={() => setFilterAgentId(agent.id)}
                    >
                      <BotIdenticon avatar={botAvatarFor(agent)} size="sm" />
                      <span className="truncate">{agent.name}</span>
                    </FilterMenuItem>
                  ))}
                </MenuGroup>
                <MenuSeparator />
                <MenuGroup label="Priority">
                  <FilterMenuItem
                    selected={filterPriority === null}
                    onClick={() => setFilterPriority(null)}
                  >
                    Any priority
                  </FilterMenuItem>
                  {ISSUE_PRIORITY_ORDER.map((p) => {
                    const meta = ISSUE_PRIORITY_META[p];
                    return (
                      <FilterMenuItem
                        key={p}
                        selected={filterPriority === p}
                        onClick={() => setFilterPriority(p)}
                      >
                        <Icon icon={meta.icon} className={cn("size-[0.9375rem]", meta.iconClass)} />
                        <span>{meta.label}</span>
                      </FilterMenuItem>
                    );
                  })}
                </MenuGroup>
              </MenuPopup>
            </Menu.Root>

            <Button
              variant="outline"
              size="md"
              aria-label="Toggle Backlog, Done, and Canceled columns"
              onClick={() => setShowSecondaryColumns((prev) => !prev)}
              className={cn(
                "h-7 border-edge bg-panel px-2.5 text-label text-fg-secondary",
                showSecondaryColumns && "bg-selected text-fg",
              )}
            >
              <Icon icon={ConfigIcon} className="size-[0.9375rem]" />
              <span>{showSecondaryColumns ? "All columns" : "Active columns"}</span>
            </Button>
          </div>

          {hasActiveFilters && (
            <div className="flex flex-wrap items-center gap-1.5 text-meta">
              {filterAgent && (
                <FilterChip label="Bot" onClear={() => setFilterAgentId(null)}>
                  <BotIdenticon avatar={botAvatarFor(filterAgent)} size="sm" />
                  <span className="text-fg">{filterAgent.name}</span>
                </FilterChip>
              )}
              {filterPriority && (
                <FilterChip label="Priority" onClear={() => setFilterPriority(null)}>
                  <span className="text-fg">{ISSUE_PRIORITY_META[filterPriority].label}</span>
                </FilterChip>
              )}
              {query.trim().length > 0 && (
                <FilterChip label="Search" onClear={() => setQuery("")}>
                  <span className="text-fg">{query.trim()}</span>
                </FilterChip>
              )}
              <button
                type="button"
                tabIndex={0}
                onClick={() => {
                  setFilterAgentId(null);
                  setFilterPriority(null);
                  setQuery("");
                }}
                className="ml-auto cursor-pointer rounded-chip text-label text-fg-muted outline-none hover:text-fg focus-visible:shadow-focus"
              >
                Clear
              </button>
            </div>
          )}
        </div>

        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          <IssueCardMenuProvider
            onDeleted={(deleted) => deleted.id === selectedIssue?.id && selectIssue(null)}
          >
            <div data-issue-board="" className="flex min-h-0 flex-1 overflow-x-auto px-2 py-2.5">
              {visibleColumns.map((state) => (
                <IssueColumn
                  key={state}
                  state={state}
                  items={grouped[state]}
                  loading={workspaceLoading && issues.length === 0}
                  agentMap={agentMap}
                  selectedIssueId={selectedIssue?.state === state ? selectedIssue.id : null}
                  draggingIssueId={draggingIssue?.state === state ? draggingIssue.id : null}
                  isDropTarget={dragOverState === state}
                  onDragOver={handleDragOverColumn}
                  onDragLeave={handleDragLeaveColumn}
                  onDragEnd={handleDragEnd}
                  onDrop={handleDropOnColumn}
                  onCreateInColumn={openCreateInColumn}
                  onSelectIssue={selectIssue}
                  onDragStart={handleDragStart}
                />
              ))}
            </div>
          </IssueCardMenuProvider>
        </div>
      </div>

      <div
        aria-hidden
        className="hidden shrink-0 @min-[46rem]/board:block @min-[46rem]/board:w-[calc(var(--issue-sheet-w)*var(--issue-sheet-open))]"
      />

      <AnimatePresence>
        {selection.kind !== "none" && (
          <IssueSheet
            key="issue-sheet"
            selection={selection}
            column={selectedIssue ? grouped[selectedIssue.state] : []}
            agents={agents}
            allIssues={issues}
            expanded={sheetMotion.expanded}
            onExpandedChange={sheetMotion.setExpanded}
            openProgress={sheetMotion.openProgress}
            onSelectIssue={selectIssue}
            onClose={closeSheet}
            issueHref={(issue) =>
              `/issues?issue=${encodeURIComponent(issueSearchParam(issue, issues))}`
            }
          />
        )}
      </AnimatePresence>

      <LazyMount when={createOpen} onDismiss={() => setCreateOpen(false)}>
        <LazyCreateIssueDialog
          open={createOpen}
          onOpenChange={setCreateOpen}
          agents={agents}
          initialState={createInitialState}
          defaultAgentId={filterAgent?.id}
          onCreated={selectIssue}
          returnFocus={returnFocus}
        />
      </LazyMount>
    </motion.section>
  );
}

function FilterChip({
  label,
  onClear,
  children,
}: {
  readonly label: string;
  readonly onClear: () => void;
  readonly children: ReactNode;
}) {
  return (
    <span className="inline-flex h-6 items-center gap-1.5 rounded-chip border border-edge bg-panel pr-1 pl-2 text-fg-secondary">
      <span className="text-fg-muted">{label}</span>
      {children}
      <button
        type="button"
        tabIndex={0}
        onClick={onClear}
        className="grid size-4 cursor-pointer place-items-center rounded-chip text-fg-muted outline-none hover:text-fg focus-visible:shadow-focus"
      >
        <Icon icon={XIcon} className="size-[0.6875rem]" />
      </button>
    </span>
  );
}

function FilterMenuItem({
  selected,
  onClick,
  children,
}: {
  readonly selected: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Menu.Item onClick={onClick} className={cn(MENU_ITEM_CLASS, selected && "bg-selected text-fg")}>
      {children}
    </Menu.Item>
  );
}
