import {
  ArrowLeft as ArrowLeftIcon,
  ClockCircle,
  ListCheck as ListCheckIcon,
  EditOne as EditOneIcon,
  Search as SearchIcon,
  Cog as CogIcon,
  PanelLeftSolid as PanelLeftSolidIcon,
} from "@mynaui/icons-react";
import { Link, useRouterState } from "@tanstack/react-router";
import { motion, type MotionValue, useTransform } from "motion/react";
import { memo, type RefObject, useEffect, useRef, useState } from "react";
import { SkeletonSuspense } from "skullet/react";
import { SidebarAccount } from "@/components/account/SidebarAccount.tsx";
import type { SectionId } from "@/components/settings/sections.ts";
import { Button, buttonClass } from "@/components/ui/Button.tsx";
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
  const { settleThread } = useWorkspaceActions();
  const leaveSettings = useLeaveSettings();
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
        <div className="relative mt-1 flex min-h-0 flex-1 flex-col">
          <nav
            ref={navRef}
            aria-label="Workspace"
            className="scrollbar-none -mx-2 flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-2 pt-0.5 pb-6"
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

      {!isSettings && <SettledSection projectId={filterProjectId} newThreadRef={newThreadRef} />}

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

      <SidebarAccount
        actions={
          <>
            <SidebarUpdateBadge />
            <Tooltip content="Automations">
              <Link
                to="/automations"
                aria-label="Automations"
                tabIndex={0}
                className={buttonClass(
                  "ghost",
                  "icon",
                  pathname === "/automations" ? "bg-fg/7 text-fg" : "",
                )}
              >
                <Icon icon={ClockCircle} />
              </Link>
            </Tooltip>
            <Tooltip content={needsYouCount > 0 ? `Issues (${needsYouCount} need you)` : "Issues"}>
              <Link
                to="/issues"
                aria-label="Issues"
                tabIndex={0}
                className={buttonClass(
                  "ghost",
                  "icon",
                  isIssues ? "relative bg-fg/7 text-fg" : "relative",
                )}
              >
                <Icon icon={ListCheckIcon} />
                {needsYouCount > 0 && (
                  <span className="absolute top-0.5 right-0.5 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-danger px-0.5 tabular-nums text-[0.5625rem] leading-none font-semibold text-white">
                    {needsYouCount > 9 ? "9+" : needsYouCount}
                  </span>
                )}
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
                  tabIndex={0}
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
          </>
        }
      />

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
          className="desktop-drag flex h-11 shrink-0 items-center gap-1 pl-[max(0px,calc(var(--desktop-mac-left-inset)-0.5rem))]"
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
          data-sidebar-actions=""
          onDoubleClick={belowTitleBar ? undefined : handleDesktopDragDoubleClick}
          className={cn(
            "flex shrink-0 items-center pr-1",
            belowTitleBar
              ? "mb-2.5 h-9 gap-0.5 pr-1.75 pl-1.75"
              : "desktop-drag h-11 gap-1 pl-[max(0.5rem,calc(var(--desktop-mac-left-inset)-0.5rem))]",
          )}
        >
          {(showLogo || belowTitleBar) && (
            <Link
              {...masterHomeLocation()}
              tabIndex={0}
              className="flex items-center rounded-control outline-none focus-visible:shadow-focus"
            >
              <ScuttleLogo className="text-fg" wordmark={false} />
            </Link>
          )}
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
          {!belowTitleBar && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Collapse sidebar"
              data-sidebar-toggle="collapse"
              onClick={onCollapse}
            >
              <Icon icon={PanelLeftSolidIcon} />
            </Button>
          )}
        </div>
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
