import { Config as ConfigIcon, Plus as PlusIcon } from "@mynaui/icons-react";
import type { Agent, AgentIssue, AgentIssuePriority, AgentIssueState } from "@scuttle/contracts";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { AnimatePresence, motion } from "motion/react";
import { useRef, useState } from "react";
import { IssueCardMenuProvider } from "@/components/issues/IssueCardMenuProvider.tsx";
import { IssueColumn } from "@/components/issues/IssueColumn.tsx";
import { IssueFilterChips } from "@/components/issues/IssueFilterChips.tsx";
import { IssueFilterMenu } from "@/components/issues/IssueFilterMenu.tsx";
import { scopeOfPreset } from "@/components/issues/issueFilters.ts";
import { IssueSheet } from "@/components/issues/IssueSheet.tsx";
import { issueSearchParam, resolveIssueSelection } from "@/components/issues/issueSheetModel.ts";
import { useIssueSheetMotion } from "@/components/issues/useIssueSheetMotion.ts";
import { ExpandSidebarButton } from "@/components/shell/SidebarContext.tsx";
import { handleDesktopDragDoubleClick } from "@/components/shell/WindowControls.tsx";
import {
  filterIssues,
  groupIssuesByState,
  ISSUE_STATE_META,
  ISSUE_STATE_ORDER,
  type IssuePresetFilter,
} from "@/components/issues/issueMeta.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import {
  PIXEL_OPEN_SYMBOL,
  PixelArtBoard,
  PixelArtEmptyState,
} from "@/components/ui/PixelArtEmpty.tsx";
import { preloadableLazy } from "@/components/ui/preloadableLazy.ts";
import { ToolbarSearch } from "@/components/ui/ToolbarSearch.tsx";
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
  { id: "agents", label: "Agents" },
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

  const scope = scopeOfPreset(preset);
  const filterAgent = filterAgentId ? agentMap.get(filterAgentId) : undefined;

  return (
    <motion.section
      style={sheetMotion.style}
      className="@container/board relative flex min-h-0 flex-1 overflow-hidden [--issue-sheet-full:calc(var(--issue-sheet-w)_+_(100cqi_-_var(--issue-sheet-w))_*_var(--issue-sheet-expand))] [--issue-sheet-w:min(36rem,max(24rem,calc(100cqi_-_21rem)))]"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <header
          onDoubleClick={handleDesktopDragDoubleClick}
          className="desktop-drag flex h-12 shrink-0 items-center gap-2 pr-[calc(1rem+var(--desktop-controls-inset))] pl-4 @min-[46rem]/board:pr-[calc(1rem+var(--desktop-controls-inset)*(1-var(--issue-sheet-open)))]"
        >
          <ExpandSidebarButton
            className="-mr-1"
            contentClassName="pr-1"
            buttonClassName="-mr-0.5 ml-[max(-0.375rem,calc(var(--desktop-mac-canvas-inset)-1rem))]"
          />
          <h1 className="mr-1 shrink-0 text-[0.9375rem] font-medium tracking-[-0.01em] text-fg">
            Issues
          </h1>
          <div
            role="tablist"
            aria-label="Issue filters"
            className="desktop-no-drag flex items-center gap-0.5"
          >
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
                    "cursor-pointer rounded-control px-2.5 py-1 text-label font-medium outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
                    active
                      ? "bg-fg/6 text-fg"
                      : "text-fg-muted hover:bg-fg/4 hover:text-fg-secondary",
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
          <div className="flex-1" />
          <ToolbarSearch label="Search issues" value={query} onChange={setQuery} />
          <IssueFilterMenu
            filters={{ scope, agentId: filterAgentId, priority: filterPriority }}
            agents={agents}
            onScopeChange={setPreset}
            onAgentChange={setFilterAgentId}
            onPriorityChange={setFilterPriority}
          />
          <Button
            variant="ghost"
            size="icon"
            aria-label="Toggle Backlog, Done, and Canceled columns"
            tooltip={showSecondaryColumns ? "Showing all columns" : "Show Backlog & Done"}
            onClick={() => setShowSecondaryColumns((prev) => !prev)}
            className={cn("desktop-no-drag", showSecondaryColumns && "bg-fg/6 text-fg")}
          >
            <Icon icon={ConfigIcon} />
          </Button>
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

        <IssueFilterChips
          scope={scope}
          agent={filterAgent}
          priority={filterPriority}
          onClearScope={() => setPreset("all")}
          onClearAgent={() => setFilterAgentId(null)}
          onClearPriority={() => setFilterPriority(null)}
        />

        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          {issues.length === 0 && !workspaceLoading ? (
            <div className="grid min-h-0 flex-1 place-items-center overflow-y-auto px-6 pb-20">
              <PixelArtEmptyState
                art={<PixelArtBoard symbol={PIXEL_OPEN_SYMBOL} tone="blue" />}
                title="No issues yet"
              >
                <Button
                  type="button"
                  variant="keycap"
                  size="lg"
                  onClick={(event) => openCreateInColumn("todo", event.currentTarget)}
                >
                  New issue
                </Button>
              </PixelArtEmptyState>
            </div>
          ) : (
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
                    onSelectIssue={selectIssue}
                    onDragStart={handleDragStart}
                  />
                ))}
              </div>
            </IssueCardMenuProvider>
          )}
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
