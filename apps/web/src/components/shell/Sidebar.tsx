import {
  ArrowLeft as ArrowLeftIcon,
  ClockCircle as ClockCircleIcon,
  Cog as CogIcon,
  EditOne as EditOneIcon,
  GitPullRequest as GitPullRequestIcon,
  ListCheck as ListCheckIcon,
  PanelLeftSolid as PanelLeftSolidIcon,
  Search as SearchIcon,
  Sparkles as SparklesIcon,
} from "@mynaui/icons-react";
import { Link, useRouterState } from "@tanstack/react-router";
import { motion, type MotionValue, useTransform } from "motion/react";
import { memo, type RefObject, useEffect, useRef, useState } from "react";
import { SkeletonSuspense } from "skullet/react";
import { SidebarAccount } from "@/components/account/SidebarAccount.tsx";
import { ReviewsNavLink } from "@/components/reviews/ReviewsNavLink.tsx";
import type { SectionId } from "@/components/settings/sections.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { preloadableLazy, preloadWhenIdle } from "@/components/ui/preloadableLazy.ts";
import { ScuttleLogo } from "@/components/ui/ScuttleLogo.tsx";
import { SettingsSidebarSkeleton } from "@/components/ui/SkeletonSamples.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { formatShortcut } from "@/lib/shortcutLabels.ts";
import { SIDEBAR_CONTENT_FADE_START, sidebarContentOpacity } from "@/lib/sidebarMotion.ts";
import { cn } from "@/lib/utils.ts";
import { useWheelScrollGuard } from "@/lib/useWheelScrollGuard.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { masterHomeLocation } from "@/lib/workspaceScope.ts";
import { IS_MAC } from "@/speech/VoiceContext.tsx";
import { useFleet } from "@/lib/fleet.tsx";
import { AgentList } from "./AgentList.tsx";
import { LazyCreateAgentDialog } from "./lazyDialogs.ts";
import { SettledSection } from "./SettledButton.tsx";
import { useLeaveSettings } from "./settingsNavigation.ts";
import { SidebarUpdateBadge } from "./SidebarUpdateBadge.tsx";
import { SkillsOptInPrompt } from "./SkillsOptInCard.tsx";
import { type SettledNotice, SettleToast } from "./SettleToast.tsx";
import { useThreadFilter } from "./threadFilter.tsx";
import { ThreadList } from "./ThreadList.tsx";
import { handleDesktopDragDoubleClick } from "./WindowControls.tsx";

const LazySettingsSidebarNav = preloadableLazy(() =>
  import("@/components/settings/SettingsNav.tsx").then((m) => m.SettingsSidebarNav),
);

interface SidebarProps {
  readonly belowTitleBar?: boolean;
  readonly open: boolean;
  readonly contentWidth: MotionValue<number>;
  readonly collapseProgress: MotionValue<number>;
  readonly isSettings: boolean;
  readonly showLogo: boolean;
  readonly settingsSection: SectionId;
  readonly onCollapse: () => void;
  readonly onNewThread: () => void;
  readonly onSearch: () => void;
}

interface SidebarBodyProps {
  readonly isSettings: boolean;
  readonly settingsSection: SectionId;
  readonly onNewThread: () => void;
  readonly newThreadRef: RefObject<HTMLButtonElement | null>;
}

/**
 * The sidebar's scrollable body and its account row. It is memoized and takes no `open` prop, so
 * collapsing or expanding the rail re-renders the header only, never the thread list.
 */
const SidebarBody = memo(function SidebarBody({
  isSettings,
  settingsSection,
  onNewThread,
  newThreadRef,
}: SidebarBodyProps) {
  const { cloud, remotes } = useFleet();
  const needsYouCount = useWorkspaceSelector((s) => s.needsYouIssueCount);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const isIssues = pathname === "/issues";
  const isPulls = pathname === "/pulls";
  const isReviews = pathname === "/reviews";
  const isAutomations = pathname === "/automations";
  const isSkills = pathname === "/skills";
  const { settleThread } = useWorkspaceActions();
  const { projectId: filterProjectId, setProjectId: setProjectFilter } = useThreadFilter();
  const [notice, setNotice] = useState<SettledNotice | null>(null);
  const [createAgentOpen, setCreateAgentOpen] = useState(false);
  const navRef = useRef<HTMLElement | null>(null);
  useWheelScrollGuard(navRef);

  useEffect(() => preloadWhenIdle(LazySettingsSidebarNav), []);

  const prefetchSettingsNav = () => {
    void LazySettingsSidebarNav.preload();
  };

  return (
    <>
      {isSettings ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <SkeletonSuspense
            id="settings-sidebar-nav"
            label="Loading settings navigation"
            className="skullet-fill"
            skeleton={<SettingsSidebarSkeleton />}
          >
            <LazySettingsSidebarNav active={settingsSection} />
          </SkeletonSuspense>
        </div>
      ) : (
        <div className="relative mt-1 flex min-h-0 flex-1 flex-col">
          <nav
            ref={navRef}
            aria-label="Workspace"
            className="scrollbar-none -mx-2 flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-2 pt-0.5 pb-6"
          >
            <AgentList
              filterProjectId={filterProjectId}
              onFilterChange={setProjectFilter}
              onCreateAgent={() => setCreateAgentOpen(true)}
            />
            <ThreadList
              filterProjectId={filterProjectId}
              onFilterChange={setProjectFilter}
              onNewThread={onNewThread}
              onSettled={setNotice}
              scrollRef={navRef}
              newThreadRef={newThreadRef}
            />
          </nav>
          {/* Masking the scroll container costs the entire list subpixel text rendering. */}
          <div
            aria-hidden
            className="pointer-events-none absolute -inset-x-2 bottom-0 h-[20px] bg-linear-to-t from-sidebar to-transparent md:from-chrome"
          />
        </div>
      )}

      <div className="relative">
        <SettleToast
          notice={notice}
          onUndo={(id) => {
            if (cloud?.cloudThreads.some((thread) => thread.id === id) === true) {
              void cloud.updateCloudThread(id, { settledAt: null }).catch(() => undefined);
            } else {
              const remote = [...remotes.values()].find((controller) =>
                controller.store.getState().threads.some((thread) => thread.id === id),
              );
              if (remote !== undefined) void remote.actions.settleThread(id, false);
              else void settleThread(id, false);
            }
            setNotice(null);
          }}
          onDismiss={() => setNotice(null)}
        />
      </div>

      {!isSettings && <SkillsOptInPrompt />}

      {!isSettings && <SettledSection projectId={filterProjectId} newThreadRef={newThreadRef} />}

      {!isSettings && (
        <nav aria-label="Pages" className="mt-0.5 flex shrink-0 flex-col gap-0.5">
          <Tooltip content={needsYouCount > 0 ? `${needsYouCount} need you` : undefined}>
            <Link
              to="/issues"
              aria-label="Issues"
              aria-current={isIssues ? "page" : undefined}
              tabIndex={0}
              className={cn(
                "flex h-[1.875rem] items-center gap-2 rounded-row px-2 text-label outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
                isIssues ? "bg-fg/6 text-fg" : "text-fg-secondary hover:bg-fg/4 hover:text-fg",
              )}
            >
              <Icon
                icon={ListCheckIcon}
                className={cn("size-[0.9375rem] shrink-0", isIssues ? "text-fg" : "text-fg-muted")}
              />
              <span className="min-w-0 flex-1 truncate">Issues</span>
              {needsYouCount > 0 && (
                <span className="shrink-0 text-meta text-fg-muted tabular-nums">
                  {needsYouCount}
                </span>
              )}
            </Link>
          </Tooltip>
          <Link
            to="/pulls"
            aria-label="Pull requests"
            aria-current={isPulls ? "page" : undefined}
            tabIndex={0}
            className={cn(
              "flex h-[1.875rem] items-center gap-2 rounded-row px-2 text-label outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
              isPulls ? "bg-fg/6 text-fg" : "text-fg-secondary hover:bg-fg/4 hover:text-fg",
            )}
          >
            <Icon
              icon={GitPullRequestIcon}
              className={cn("size-[0.9375rem] shrink-0", isPulls ? "text-fg" : "text-fg-muted")}
            />
            <span className="min-w-0 flex-1 truncate">Pull requests</span>
          </Link>
          <ReviewsNavLink active={isReviews} />
          <Link
            to="/automations"
            aria-label="Automations"
            aria-current={isAutomations ? "page" : undefined}
            tabIndex={0}
            className={cn(
              "flex h-[1.875rem] items-center gap-2 rounded-row px-2 text-label outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
              isAutomations ? "bg-fg/6 text-fg" : "text-fg-secondary hover:bg-fg/4 hover:text-fg",
            )}
          >
            <Icon
              icon={ClockCircleIcon}
              className={cn(
                "size-[0.9375rem] shrink-0",
                isAutomations ? "text-fg" : "text-fg-muted",
              )}
            />
            <span className="min-w-0 flex-1 truncate">Automations</span>
          </Link>
          <Link
            to="/skills"
            aria-label="Skills"
            aria-current={isSkills ? "page" : undefined}
            tabIndex={0}
            className={cn(
              "flex h-[1.875rem] items-center gap-2 rounded-row px-2 text-label outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
              isSkills ? "bg-fg/6 text-fg" : "text-fg-secondary hover:bg-fg/4 hover:text-fg",
            )}
          >
            <Icon
              icon={SparklesIcon}
              className={cn("size-[0.9375rem] shrink-0", isSkills ? "text-fg" : "text-fg-muted")}
            />
            <span className="min-w-0 flex-1 truncate">Skills</span>
          </Link>
          <Link
            to="/settings/$section"
            params={{ section: "general" }}
            aria-label="Settings"
            tabIndex={0}
            onMouseEnter={prefetchSettingsNav}
            onFocus={prefetchSettingsNav}
            className="flex h-[1.875rem] items-center gap-2 rounded-row px-2 text-label text-fg-secondary outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-fg/4 hover:text-fg focus-visible:shadow-focus"
          >
            <Icon icon={CogIcon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
            <span className="min-w-0 flex-1 truncate">Settings</span>
          </Link>
        </nav>
      )}

      <SidebarAccount actions={<SidebarUpdateBadge />} />

      <LazyMount when={createAgentOpen} onDismiss={() => setCreateAgentOpen(false)}>
        <LazyCreateAgentDialog open={createAgentOpen} onOpenChange={setCreateAgentOpen} />
      </LazyMount>
    </>
  );
});

export function Sidebar({
  belowTitleBar = false,
  open,
  contentWidth,
  collapseProgress,
  isSettings,
  showLogo,
  settingsSection,
  onCollapse,
  onNewThread,
  onSearch,
}: SidebarProps) {
  const contentOpacity = useTransform(collapseProgress, sidebarContentOpacity);
  const contentX = useTransform(collapseProgress, [SIDEBAR_CONTENT_FADE_START, 1], [0, -8]);
  const restVisibility = useTransform(collapseProgress, (p) => (p < 1 ? "visible" : "hidden"));
  const leaveSettings = useLeaveSettings();
  const newThreadRef = useRef<HTMLButtonElement | null>(null);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const isHome = pathname === "/";

  return (
    <motion.div
      inert={!open}
      style={{
        width: contentWidth,
        opacity: contentOpacity,
        x: contentX,
        visibility: open ? "visible" : restVisibility,
      }}
      className={cn(
        "flex h-full shrink-0 flex-col px-2 pb-2",
        belowTitleBar ? "pt-1.5" : "pt-[calc(0.5rem+1px)]",
      )}
    >
      {isSettings ? (
        <div
          onDoubleClick={handleDesktopDragDoubleClick}
          className="desktop-drag flex h-10 shrink-0 items-center justify-between gap-1 pr-1 pl-[max(0px,calc(var(--desktop-mac-left-inset)-0.5rem))]"
        >
          <button
            type="button"
            tabIndex={0}
            onClick={leaveSettings}
            aria-label="Back to workspace"
            className="flex h-7 min-w-0 cursor-pointer items-center gap-2 rounded-row px-2 text-label text-fg-secondary outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-fg/4 hover:text-fg focus-visible:shadow-focus"
          >
            <Icon icon={ArrowLeftIcon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
            <span className="truncate">Back</span>
          </button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Collapse sidebar"
            data-sidebar-toggle="collapse"
            onClick={onCollapse}
          >
            <Icon icon={PanelLeftSolidIcon} />
          </Button>
        </div>
      ) : (
        <>
          <div
            onDoubleClick={handleDesktopDragDoubleClick}
            className="desktop-drag flex h-10 shrink-0 items-center gap-1 pr-1 pl-[max(0.5rem,calc(var(--desktop-mac-left-inset)-0.5rem))]"
          >
            {showLogo && (
              <Link
                {...masterHomeLocation()}
                tabIndex={0}
                data-sidebar-logo=""
                className="flex items-center rounded-control outline-none focus-visible:shadow-focus"
              >
                <ScuttleLogo className="text-fg" wordmark={false} />
              </Link>
            )}
            <div className="flex-1" />
            <Button
              variant="ghost"
              size="icon"
              aria-label="Collapse sidebar"
              data-sidebar-toggle="collapse"
              onClick={onCollapse}
            >
              <Icon icon={PanelLeftSolidIcon} />
            </Button>
          </div>
          <div data-sidebar-actions="" className="mb-1.5 flex shrink-0 flex-col gap-0.5">
            <button
              ref={newThreadRef}
              type="button"
              tabIndex={0}
              aria-label="New thread"
              aria-current={isHome ? "page" : undefined}
              onClick={onNewThread}
              className={cn(
                "flex h-[1.875rem] w-full items-center gap-2 rounded-row px-2 text-left text-label outline-none transition-colors duration-(--dur-hover) ease-hover focus-visible:shadow-focus",
                isHome ? "bg-fg/6 text-fg" : "text-fg-secondary hover:bg-fg/4 hover:text-fg",
              )}
            >
              <Icon
                icon={EditOneIcon}
                className={cn("size-[0.9375rem] shrink-0", isHome ? "text-fg" : "text-fg-muted")}
              />
              <span className="min-w-0 flex-1 truncate">New thread</span>
            </button>
            <button
              type="button"
              tabIndex={0}
              aria-label={`Search (${formatShortcut(IS_MAC, ["mod"], "K")})`}
              onClick={onSearch}
              className="group/search flex h-[1.875rem] w-full items-center gap-2 rounded-row px-2 text-left text-label text-fg-secondary outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-fg/4 hover:text-fg focus-visible:shadow-focus"
            >
              <Icon icon={SearchIcon} className="size-[0.9375rem] shrink-0 text-fg-muted" />
              <span className="min-w-0 flex-1 truncate">Search</span>
              <span className="shrink-0 text-meta text-fg-faint opacity-0 transition-opacity duration-(--dur-hover) group-hover/search:opacity-100 group-focus-visible/search:opacity-100">
                {formatShortcut(IS_MAC, ["mod"], "K")}
              </span>
            </button>
          </div>
        </>
      )}

      <SidebarBody
        isSettings={isSettings}
        settingsSection={settingsSection}
        onNewThread={onNewThread}
        newThreadRef={newThreadRef}
      />
    </motion.div>
  );
}
