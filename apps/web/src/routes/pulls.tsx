import { Menu } from "@base-ui/react/menu";
import {
  Filter as FilterIcon,
  Refresh as RefreshIcon,
  Search as SearchIcon,
} from "@mynaui/icons-react";
import { createFileRoute } from "@tanstack/react-router";
import { AnimatePresence } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { useGithubForge } from "@/components/git/useGithubForge.ts";
import { PullDetailPage, PullDetailPane } from "@/components/pulls/PullDetailPane.tsx";
import { PullRequestDetail } from "@/components/pulls/PullRequestDetail.tsx";
import { PullRequestList } from "@/components/pulls/PullRequestList.tsx";
import {
  PullRequestListSkeleton,
  PullRequestsEmpty,
  PullRequestsLoadError,
  PullRequestsNotice,
} from "@/components/pulls/PullRequestStates.tsx";
import { PullRequestSearchField } from "@/components/pulls/PullRequestSearchField.tsx";
import { PullRequestsSignIn } from "@/components/pulls/PullRequestsSignIn.tsx";
import { type PullTab, PullTabs } from "@/components/pulls/PullTabs.tsx";
import {
  findOriginThread,
  findWatch,
  groupPullRequests,
  type PullRequestEntry,
} from "@/components/pulls/pullRequestGroups.ts";
import {
  fitsSplit,
  pullDetailBounds,
  useElementWidth,
  usePullDetailWidth,
} from "@/components/pulls/pullDetailWidth.ts";
import { allProjectsFailed } from "@/components/pulls/pullRequestLoad.ts";
import { matchesPullQuery } from "@/components/pulls/pullRequestSearch.ts";
import { useDetailPaneFocus } from "@/components/pulls/useDetailPaneFocus.ts";
import { usePrWatches, usePullRequestList } from "@/components/pulls/usePullRequests.ts";
import { ExpandSidebarButton } from "@/components/shell/SidebarContext.tsx";
import { handleDesktopDragDoubleClick } from "@/components/shell/WindowControls.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { MenuPopup, MenuRadioItem } from "@/components/ui/Menu.tsx";
import { isBareSlash, isEditableElement } from "@/lib/globalShortcuts.ts";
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

const ALL_PROJECTS = "all";
const SPLIT_QUERY = "(width >= 72rem)";

function PullRequestsPage() {
  const projects = useWorkspaceSelector((s) => s.projects);
  const threads = useWorkspaceSelector((s) => s.threads);
  const { pr: selectedParam } = Route.useSearch();
  const navigate = Route.useNavigate();
  const wide = useMediaQuery(SPLIT_QUERY);
  const { state, refreshing, refresh } = usePullRequestList(projects);
  const watches = usePrWatches();
  const { github, setGithub } = useGithubForge();
  const [tab, setTab] = useState<PullTab>("open");
  const [projectFilter, setProjectFilter] = useState(ALL_PROJECTS);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const detailWidth = usePullDetailWidth();

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || !isBareSlash(event)) return;
      if (isEditableElement(event.target)) return;
      if (document.querySelector('[role="dialog"]') !== null) return;
      event.preventDefault();
      setSearchOpen(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const entries = state.kind === "ready" ? state.entries : [];
  const watchedEntries = entries.filter((entry) => findWatch(watches, entry) !== undefined);
  const filtered = query.trim().length > 0 || projectFilter !== ALL_PROJECTS;
  const matches = (entry: PullRequestEntry) =>
    (projectFilter === ALL_PROJECTS || entry.projectId === projectFilter) &&
    matchesPullQuery(entry, query);
  const openMatches = entries.filter(matches);
  const watchedMatches = watchedEntries.filter(matches);
  const visible = tab === "watching" ? watchedMatches : openMatches;
  const groups = groupPullRequests(visible);
  const selected = entries.find((entry) => entry.key === selectedParam);
  const panesRef = useRef<HTMLDivElement>(null);
  const detailShown = wide && selected !== undefined;
  const panesWidth = useElementWidth(panesRef, detailShown ? undefined : fitsSplit);
  const split = wide && fitsSplit(panesWidth);
  const showList = split || selected === undefined;
  const projectsWithPulls = projects.filter((project) =>
    entries.some((entry) => entry.projectId === project.id),
  );
  const failures = state.kind === "ready" ? state.failures : [];
  const hasRepositories = state.kind === "ready" && (state.loaded > 0 || failures.length > 0);

  useDetailPaneFocus(selected?.key ?? null, split);

  const closeDetail = () => {
    void navigate({ to: "/pulls", search: {}, replace: true });
  };

  const closeSearch = () => {
    setQuery("");
    setSearchOpen(false);
  };

  const listHeader = (
    <header
      onDoubleClick={handleDesktopDragDoubleClick}
      className={cn(
        "desktop-drag flex h-12 shrink-0 items-center gap-2 pr-3 pl-4",
        selected === undefined && "md:pr-[calc(0.75rem+var(--desktop-controls-inset))]",
      )}
    >
      <ExpandSidebarButton
        className="-mr-1"
        contentClassName="pr-1"
        buttonClassName="-mr-0.5 ml-[max(-0.375rem,calc(var(--desktop-mac-canvas-inset)-1rem))]"
      />
      <h1 className="mr-1 shrink-0 whitespace-nowrap text-[0.9375rem] font-medium tracking-[-0.01em] text-fg">
        Pull requests
      </h1>
      <div className="desktop-no-drag flex items-center">
        <PullTabs
          tab={tab}
          onTabChange={setTab}
          filtered={filtered}
          counts={{
            open: { shown: openMatches.length, total: entries.length },
            watching: { shown: watchedMatches.length, total: watchedEntries.length },
          }}
        />
      </div>
      <div className="flex-1" />
      {searchOpen ? (
        <PullRequestSearchField
          value={query}
          onChange={setQuery}
          onClose={closeSearch}
          className="desktop-no-drag w-48"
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
      <Menu.Root modal={false}>
        <Menu.Trigger
          aria-label="Filter by project"
          title={projects.find((project) => project.id === projectFilter)?.name ?? "All projects"}
          className={cn(
            "desktop-no-drag inline-flex size-8 cursor-pointer items-center justify-center rounded-control text-fg-muted outline-none transition-colors hover:bg-fg/6 hover:text-fg focus-visible:shadow-focus",
            projectFilter !== ALL_PROJECTS && "bg-raised text-fg",
          )}
        >
          <Icon icon={FilterIcon} className="size-[0.9375rem]" />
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
  );

  const body = selected !== undefined && (
    <PullRequestDetail
      entry={selected}
      thread={findOriginThread(threads, selected)}
      watch={findWatch(watches, selected)}
      watchThread={threads.find((thread) => thread.id === findWatch(watches, selected)?.threadId)}
      showBack={!split}
    />
  );
  return (
    <section className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <div ref={panesRef} className="flex min-h-0 flex-1">
        {showList && (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {listHeader}
            <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto">
              {github !== null && !github.connected && (
                <PullRequestsSignIn
                  oauthAvailable={github.oauthAvailable}
                  onSignedIn={(next) => {
                    setGithub(next);
                    refresh();
                  }}
                />
              )}
              {state.kind === "loading" ? (
                <PullRequestListSkeleton />
              ) : allProjectsFailed(state) ? (
                <PullRequestsLoadError failures={failures} />
              ) : (
                <>
                  <PullRequestsNotice failures={failures} capped={state.capped} />
                  {groups.length === 0 ? (
                    <PullRequestsEmpty
                      tab={tab}
                      filtered={filtered}
                      hasProjects={hasRepositories}
                    />
                  ) : (
                    <PullRequestList
                      groups={groups}
                      selectedKey={selected?.key ?? null}
                      watches={watches}
                    />
                  )}
                </>
              )}
            </div>
          </div>
        )}

        {selected !== undefined && !split && (
          <PullDetailPage contentKey={selected.key} onClose={closeDetail}>
            {body}
          </PullDetailPage>
        )}

        {split && (
          <AnimatePresence initial={false}>
            {selected !== undefined && (
              <PullDetailPane
                key="detail"
                width={detailWidth.width}
                bounds={pullDetailBounds(panesWidth)}
                contentKey={selected.key}
                onResize={detailWidth.resize}
                onResizeEnd={detailWidth.commit}
                onReset={detailWidth.reset}
                onClose={closeDetail}
              >
                {body}
              </PullDetailPane>
            )}
          </AnimatePresence>
        )}
      </div>
    </section>
  );
}
