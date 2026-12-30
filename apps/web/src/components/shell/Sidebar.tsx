import { ArrowLeft as ArrowLeftIcon, PanelLeft as PanelLeftIcon } from "@mynaui/icons-react";
import { Link } from "@tanstack/react-router";
import { motion, type MotionValue, useTransform } from "motion/react";
import { memo, type RefObject, useEffect, useRef, useState } from "react";
import { SkeletonSuspense } from "skullet/react";
import type { SectionId } from "@/components/settings/sections.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { preloadableLazy, preloadWhenIdle } from "@/components/ui/preloadableLazy.ts";
import { ScuttleLogo } from "@/components/ui/ScuttleLogo.tsx";
import { SettingsSidebarSkeleton } from "@/components/ui/SkeletonSamples.tsx";
import { SIDEBAR_CONTENT_FADE_START, sidebarContentOpacity } from "@/lib/sidebarMotion.ts";
import { cn } from "@/lib/utils.ts";
import { useWheelScrollGuard } from "@/lib/useWheelScrollGuard.ts";
import { useWorkspaceActions } from "@/lib/workspace.tsx";
import { rootLocation } from "@/lib/workspaceScope.ts";
import { useFleet } from "@/lib/fleet.tsx";
import { AgentList } from "./AgentList.tsx";
import { LazyCreateAgentDialog } from "./lazyDialogs.ts";
import { ProjectList } from "./ProjectList.tsx";
import { SettledSection } from "./SettledButton.tsx";
import { useLeaveSettings } from "./settingsNavigation.ts";
import { SidebarFooter } from "./SidebarFooter.tsx";
import { SidebarQuickLinks } from "./SidebarQuickLinks.tsx";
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
 * The sidebar's scrollable body and its footer. It is memoized and takes no `open` prop, so
 * collapsing or expanding the rail re-renders the header only, never the thread list.
 */
const SidebarBody = memo(function SidebarBody({
  isSettings,
  settingsSection,
  onNewThread,
  newThreadRef,
}: SidebarBodyProps) {
  const { cloud, remotes } = useFleet();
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
        <div className="relative mt-2 flex min-h-0 flex-1 flex-col">
          <nav
            ref={navRef}
            aria-label="Workspace"
            className="scrollbar-none -mx-2 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2 pt-1 pb-6"
          >
            <ProjectList projectId={filterProjectId} onSelect={setProjectFilter} />
            <AgentList
              filterProjectId={filterProjectId}
              onCreateAgent={() => setCreateAgentOpen(true)}
            />
            <ThreadList
              filterProjectId={filterProjectId}
              onNewThread={onNewThread}
              onSettled={setNotice}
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

      <SidebarFooter isSettings={isSettings} onPrefetchSettings={prefetchSettingsNav} />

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
            <Icon icon={PanelLeftIcon} />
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
                {...rootLocation()}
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
              <Icon icon={PanelLeftIcon} />
            </Button>
          </div>
          <SidebarQuickLinks
            onNewThread={onNewThread}
            onSearch={onSearch}
            newThreadRef={newThreadRef}
          />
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
