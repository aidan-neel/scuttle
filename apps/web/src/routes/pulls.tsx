import { Menu } from "@base-ui/react/menu";
import {
  ChevronDown as ChevronDownIcon,
  Refresh as RefreshIcon,
  Search as SearchIcon,
} from "@mynaui/icons-react";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { IssueSearchField } from "@/components/issues/IssueSearchField.tsx";
import { PullRequestDetail } from "@/components/pulls/PullRequestDetail.tsx";
import { PullRequestList } from "@/components/pulls/PullRequestList.tsx";
import {
  PullRequestListSkeleton,
  PullRequestsEmpty,
} from "@/components/pulls/PullRequestStates.tsx";
import {
  findOriginThread,
  findWatch,
  groupPullRequests,
  type PullRequestEntry,
} from "@/components/pulls/pullRequestGroups.ts";
import { usePrWatches, usePullRequestList } from "@/components/pulls/usePullRequests.ts";
import { ExpandSidebarButton } from "@/components/shell/SidebarContext.tsx";
import { handleDesktopDragDoubleClick } from "@/components/shell/WindowControls.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MenuPopup, MenuRadioItem } from "@/components/ui/Menu.tsx";
import { HorizontalSlidingIndicator } from "@/components/ui/SlidingTabIndicator.tsx";
import { useMediaQuery } from "@/lib/sidebarDrawer.ts";
import { cn } from "@/lib/utils.ts";
import { useWorkspaceSelector } from "@/lib/workspace.tsx";

interface PullsSearch {
  readonly pr?: string;
}

export const Route = createFileRoute("/pulls")({
  validateSearch: (search: Record<string, unknown>): PullsSearch => {
    const pr = search["pr"];
    return typeof pr === "string" && pr.length > 0 ? { pr } : {};
  },
  component: PullRequestsPage,
});

type PullTab = "open" | "watching";

const ALL_PROJECTS = "all";
const SPLIT_QUERY = "(width >= 72rem)";

function PullRequestsPage() {
  const projects = useWorkspaceSelector((s) => s.projects);
  const threads = useWorkspaceSelector((s) => s.threads);
  const { pr: selectedParam } = Route.useSearch();
  const split = useMediaQuery(SPLIT_QUERY);
  const { state, refreshing, refresh } = usePullRequestList(projects);
  const watches = usePrWatches();
  const [tab, setTab] = useState<PullTab>("open");
  const [projectFilter, setProjectFilter] = useState(ALL_PROJECTS);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");

  const entries = state.kind === "ready" ? state.entries : [];
  const watchedEntries = entries.filter((entry) => findWatch(watches, entry) !== undefined);
  const needle = query.trim().toLowerCase();
  const visible = (tab === "watching" ? watchedEntries : entries).filter(
    (entry) =>
      (projectFilter === ALL_PROJECTS || entry.projectId === projectFilter) &&
      (needle.length === 0 || entry.pull.title.toLowerCase().includes(needle)),
  );
  const groups = groupPullRequests(visible);
  const firstKey = groups[0]?.entries[0]?.key ?? null;
  const selected: PullRequestEntry | undefined =
    entries.find((entry) => entry.key === selectedParam) ??
    (split ? visible.find((entry) => entry.key === firstKey) : undefined);
  const showDetail = selected !== undefined && (split || selectedParam !== undefined);
  const showList = split || !showDetail;
  const projectsWithPulls = projects.filter((project) =>
    entries.some((entry) => entry.projectId === project.id),
  );

  const closeSearch = () => {
    setQuery("");
    setSearchOpen(false);
  };

  return (
    <section className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <header
        onDoubleClick={handleDesktopDragDoubleClick}
        className="desktop-drag flex h-11 shrink-0 items-center gap-2 border-b border-line pr-[calc(1rem+var(--desktop-controls-inset))] pl-4"
      >
        <ExpandSidebarButton
          className="-mr-2"
          contentClassName="pr-2"
          buttonClassName="-mr-0.5 ml-[calc(var(--desktop-mac-left-inset)-0.375rem)]"
        />
        <h1 className="font-display text-title font-medium tracking-tight text-fg">
          Pull requests
        </h1>
        <div className="flex-1" />
        {searchOpen ? (
          <IssueSearchField
            value={query}
            onChange={setQuery}
            onClose={closeSearch}
            label="Search pull requests"
          />
        ) : (
          <Button
            variant="ghost"
            size="icon"
            aria-label="Search pull requests"
            onClick={() => setSearchOpen(true)}
            className="desktop-no-drag"
          >
            <Icon icon={SearchIcon} />
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          aria-label="Refresh pull requests"
          disabled={refreshing}
          onClick={refresh}
          className="desktop-no-drag"
        >
          <Icon icon={RefreshIcon} className={cn(refreshing && "opacity-50")} />
        </Button>
      </header>

      <div className="flex min-h-0 flex-1">
        {showList && (
          <div
            className={cn(
              "flex min-h-0 flex-col",
              split ? "w-[min(33.75rem,50%)] shrink-0 border-r border-line" : "min-w-0 flex-1",
            )}
          >
            <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
              <div
                role="tablist"
                aria-label="Pull request filters"
                className="relative flex items-center gap-5 self-stretch"
              >
                <HorizontalSlidingIndicator
                  activeKey={tab}
                  matchCross={false}
                  className="bottom-[-1px] h-0.5 rounded-full bg-fg"
                />
                <TabButton active={tab === "open"} onClick={() => setTab("open")}>
                  Open <Count value={entries.length} />
                </TabButton>
                <TabButton active={tab === "watching"} onClick={() => setTab("watching")}>
                  Watching <Count value={watchedEntries.length} />
                </TabButton>
              </div>
              <div className="flex-1" />
              <Menu.Root>
                <Menu.Trigger className="inline-flex h-7 max-w-48 cursor-pointer items-center gap-1.5 rounded-control border border-edge bg-panel px-2.5 text-label text-fg-secondary outline-none hover:border-edge-strong hover:text-fg focus-visible:shadow-focus">
                  <span className="truncate">
                    {projects.find((project) => project.id === projectFilter)?.name ??
                      "All projects"}
                  </span>
                  <Icon icon={ChevronDownIcon} className="size-3 shrink-0 text-fg-muted" />
                </Menu.Trigger>
                <MenuPopup label="Filter by project" align="end" className="min-w-48">
                  <Menu.RadioGroup value={projectFilter} onValueChange={setProjectFilter}>
                    <MenuRadioItem value={ALL_PROJECTS}>All projects</MenuRadioItem>
                    {projectsWithPulls.map((project) => (
                      <MenuRadioItem key={project.id} value={project.id}>
                        <span className="truncate">{project.name}</span>
                      </MenuRadioItem>
                    ))}
                  </Menu.RadioGroup>
                </MenuPopup>
              </Menu.Root>
            </div>

            <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
              {state.kind === "loading" ? (
                <PullRequestListSkeleton />
              ) : groups.length === 0 ? (
                <PullRequestsEmpty
                  tab={tab}
                  filtered={needle.length > 0 || projectFilter !== ALL_PROJECTS}
                  failures={state.failures}
                  hasProjects={projects.some((project) => project.isGitRepo)}
                />
              ) : (
                <>
                  <PullRequestList
                    groups={groups}
                    selectedKey={selected?.key ?? null}
                    watches={watches}
                  />
                  {state.failures.length > 0 && (
                    <p className="px-4 pb-4 text-meta text-fg-muted">
                      Skipped {state.failures.map((failure) => failure.projectName).join(", ")}:{" "}
                      {state.failures[0]?.message}
                    </p>
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {showDetail && selected !== undefined && (
          <div className="scrollbar-thin min-h-0 min-w-0 flex-1 overflow-y-auto">
            <PullRequestDetail
              entry={selected}
              thread={findOriginThread(threads, selected)}
              watch={findWatch(watches, selected)}
              watchThread={threads.find(
                (thread) => thread.id === findWatch(watches, selected)?.threadId,
              )}
              showBack={!split}
            />
          </div>
        )}
      </div>
    </section>
  );
}

function Count({ value }: { readonly value: number }) {
  return <span className="font-mono text-meta text-fg-muted">{value}</span>;
}

function TabButton({
  active,
  onClick,
  children,
}: {
  readonly active: boolean;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn(
        "relative flex h-full cursor-pointer items-center gap-1.5 text-body outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
        active ? "text-fg" : "text-fg-muted hover:text-fg-secondary",
      )}
    >
      {children}
    </button>
  );
}
