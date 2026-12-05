import {
  ArrowLeft as ArrowLeftIcon,
  ListCheck as ListCheckIcon,
  EditOne as EditOneIcon,
  GitPullRequest as GitPullRequestIcon,
  Search as SearchIcon,
  Cog as CogIcon,
  PanelLeftSolid as PanelLeftSolidIcon,
} from "@mynaui/icons-react";
import type { ConnectionState } from "@scuttle/client-runtime";
import type { ProjectId } from "@scuttle/shared/ids";
import { Link, useRouterState } from "@tanstack/react-router";
import { motion, type MotionValue, useTransform } from "motion/react";
import { lazy, useEffect, useRef, useState } from "react";
import { SkeletonSuspense } from "skullet/react";
import type { SectionId } from "@/components/settings/sections.ts";
import { Button, buttonClass } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { ScuttleLogo } from "@/components/ui/ScuttleLogo.tsx";
import { SettingsSidebarSkeleton } from "@/components/ui/SkeletonSamples.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { formatShortcut } from "@/lib/shortcutLabels.ts";
import { SIDEBAR_CONTENT_FADE_START, sidebarContentOpacity } from "@/lib/sidebarMotion.ts";
import { useWheelScrollGuard } from "@/lib/useWheelScrollGuard.ts";
import { useWorkspaceActions, useWorkspaceSelector } from "@/lib/workspace.tsx";
import { NEW_THREAD_LOCATION } from "@/lib/workspaceTabRestore.ts";
import { IS_MAC } from "@/speech/VoiceContext.tsx";
import { AgentList } from "./AgentList.tsx";
import { ConnectionStatus } from "./ConnectionStatus.tsx";
import { CreateAgentDialog } from "./CreateAgentDialog.tsx";
import { type Desk, DeskSwitch, deskPanelId, deskTabId, ReviewDeskPanel } from "./DeskSwitch.tsx";
import { SettledSection } from "./SettledButton.tsx";
import { useLeaveSettings } from "./settingsNavigation.ts";
import { type SettledNotice, SettleToast } from "./SettleToast.tsx";
import { ThreadList } from "./ThreadList.tsx";
import { handleDesktopDragDoubleClick } from "./WindowControls.tsx";

const loadSettingsSidebarNav = () => import("@/components/settings/SettingsNav.tsx");

const LazySettingsSidebarNav = lazy(() =>
  loadSettingsSidebarNav().then((m) => ({ default: m.SettingsSidebarNav })),
);

interface SidebarProps {
  readonly connection: ConnectionState;
  readonly open: boolean;
  readonly contentWidth: MotionValue<number>;
  readonly collapseProgress: MotionValue<number>;
  readonly isSettings: boolean;
  readonly settingsSection: SectionId;
  readonly onCollapse: () => void;
  readonly onNewThread: () => void;
  readonly onSearch: () => void;
}

export function Sidebar({
  connection,
  open,
  contentWidth,
  collapseProgress,
  isSettings,
  settingsSection,
  onCollapse,
  onNewThread,
  onSearch,
}: SidebarProps) {
  const contentOpacity = useTransform(collapseProgress, sidebarContentOpacity);
  const contentX = useTransform(collapseProgress, [SIDEBAR_CONTENT_FADE_START, 1], [0, -8]);
  const projects = useWorkspaceSelector((s) => s.projects);
  const needsYouCount = useWorkspaceSelector((s) => s.needsYouIssueCount);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const isIssues = pathname === "/issues";
  const isPulls = pathname === "/pulls";
  const { settleThread } = useWorkspaceActions();
  const leaveSettings = useLeaveSettings();
  const [projectFilter, setProjectFilter] = useState<ProjectId | null>(null);
  const filterProjectId = projects.some((project) => project.id === projectFilter)
    ? projectFilter
    : null;
  const [notice, setNotice] = useState<SettledNotice | null>(null);
  const [createAgentOpen, setCreateAgentOpen] = useState(false);
  const [createAgentMounted, setCreateAgentMounted] = useState(false);
  const [desk, setDesk] = useState<Desk>("build");
  const navRef = useRef<HTMLElement | null>(null);
  const newThreadRef = useRef<HTMLButtonElement | null>(null);
  useWheelScrollGuard(navRef);

  useEffect(() => {
    const warm = () => {
      void loadSettingsSidebarNav();
    };
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(warm, { timeout: 1500 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = window.setTimeout(warm, 900);
    return () => window.clearTimeout(timer);
  }, []);

  const openCreateAgent = () => {
    setCreateAgentMounted(true);
    setCreateAgentOpen(true);
  };

  const prefetchSettingsNav = () => {
    void loadSettingsSidebarNav();
  };

  return (
    <>
      <motion.div
        inert={!open}
        style={{ width: contentWidth, opacity: contentOpacity, x: contentX }}
        className="flex h-full shrink-0 flex-col px-2 pt-[max(0.5rem,var(--desktop-mac-top-inset))] pb-2"
      >
        {isSettings ? (
          <div
            onDoubleClick={handleDesktopDragDoubleClick}
            className="desktop-drag flex h-11 shrink-0 items-center gap-1"
          >
            <button
              type="button"
              tabIndex={0}
              onClick={leaveSettings}
              className="flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-row px-2 text-left text-[0.9375rem] font-medium tracking-tight text-fg-secondary outline-none transition-colors duration-(--dur-hover) ease-hover hover:bg-(--wash) hover:text-fg focus-visible:shadow-focus"
            >
              <Icon icon={ArrowLeftIcon} className="size-[1.0625rem] shrink-0" />
              <span className="truncate">Settings</span>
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
          <div
            onDoubleClick={handleDesktopDragDoubleClick}
            className="desktop-drag flex h-11 shrink-0 items-center gap-1 pr-1 pl-2"
          >
            <Link
              {...NEW_THREAD_LOCATION}
              className="flex items-center rounded-control outline-none focus-visible:shadow-focus"
            >
              <ScuttleLogo className="text-fg" />
            </Link>
            <div className="flex-1" />
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Search (${formatShortcut(IS_MAC, ["mod"], "K")})`}
              onClick={onSearch}
            >
              <Icon icon={SearchIcon} />
            </Button>
            <Button
              ref={newThreadRef}
              variant="ghost"
              size="icon"
              aria-label="New thread"
              onClick={onNewThread}
            >
              <Icon icon={EditOneIcon} />
            </Button>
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
        )}

        {!isSettings && <DeskSwitch value={desk} onChange={setDesk} className="mt-0.5 shrink-0" />}

        {isSettings ? (
          <div className="mt-0.5 flex min-h-0 flex-1 flex-col">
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
          <div
            role="tabpanel"
            id={deskPanelId("build")}
            aria-labelledby={deskTabId("build")}
            hidden={desk !== "build"}
            className="relative mt-1 flex min-h-0 flex-1 flex-col"
          >
            <nav
              ref={navRef}
              aria-label="Workspace"
              className="scrollbar-none scroll-fade-y -mx-2 flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-2 pt-0.5 pb-6"
            >
              <AgentList
                filterProjectId={filterProjectId}
                onFilterChange={setProjectFilter}
                onCreateAgent={openCreateAgent}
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
          </div>
        )}

        {!isSettings && desk === "review" && <ReviewDeskPanel />}

        {!isSettings && desk === "build" && <SettledSection projectId={filterProjectId} />}

        <div className="relative">
          <SettleToast
            notice={notice}
            onUndo={(id) => {
              void settleThread(id, false);
              setNotice(null);
            }}
            onDismiss={() => setNotice(null)}
          />
        </div>

        <div className="mt-2 flex h-9 items-center gap-2 pr-1 pl-2">
          <span className="grid size-6 place-items-center rounded-chip bg-avatar text-meta font-medium text-on-avatar">
            S
          </span>
          <ConnectionStatus connection={connection} />
          <Tooltip content={needsYouCount > 0 ? `Issues (${needsYouCount} need you)` : "Issues"}>
            <Link
              to="/issues"
              aria-label="Issues"
              className={buttonClass(
                "ghost",
                "icon",
                isIssues ? "relative bg-fg/7 text-fg" : "relative",
              )}
            >
              <Icon icon={ListCheckIcon} />
              {needsYouCount > 0 && (
                <span className="absolute top-0.5 right-0.5 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-danger px-0.5 font-mono text-[0.5625rem] leading-none font-semibold text-white">
                  {needsYouCount > 9 ? "9+" : needsYouCount}
                </span>
              )}
            </Link>
          </Tooltip>
          <Tooltip content="Pull requests">
            <Link
              to="/pulls"
              aria-label="Pull requests"
              className={buttonClass("ghost", "icon", isPulls ? "bg-fg/7 text-fg" : undefined)}
            >
              <Icon icon={GitPullRequestIcon} />
            </Link>
          </Tooltip>
          {isSettings ? (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Close settings"
              onClick={leaveSettings}
              className="bg-fg/7 text-fg"
            >
              <Icon icon={CogIcon} />
            </Button>
          ) : (
            <Tooltip content="Settings">
              <Link
                to="/settings/$section"
                params={{ section: "general" }}
                aria-label="Settings"
                onMouseEnter={prefetchSettingsNav}
                onFocus={prefetchSettingsNav}
                className={buttonClass("ghost", "icon", "group/settings")}
              >
                <Icon
                  icon={CogIcon}
                  className="transition-transform duration-500 ease-out-quint group-hover/settings:rotate-45"
                />
              </Link>
            </Tooltip>
          )}
        </div>
      </motion.div>

      {(createAgentMounted || createAgentOpen) && (
        <CreateAgentDialog open={createAgentOpen} onOpenChange={setCreateAgentOpen} />
      )}
    </>
  );
}
