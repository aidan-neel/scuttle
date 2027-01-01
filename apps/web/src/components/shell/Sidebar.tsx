import { ArrowLeft as ArrowLeftIcon, PanelLeft as PanelLeftIcon } from "@mynaui/icons-react";
import { motion, type MotionValue, useTransform } from "motion/react";
import { memo, useEffect } from "react";
import { SkeletonSuspense } from "skullet/react";
import { LiveSidebar } from "@/components/captains/integration/LiveSidebar.tsx";
import type { SectionId } from "@/components/settings/sections.ts";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { preloadableLazy, preloadWhenIdle } from "@/components/ui/preloadableLazy.ts";
import { SettingsSidebarSkeleton } from "@/components/ui/SkeletonSamples.tsx";
import { SIDEBAR_CONTENT_FADE_START, sidebarContentOpacity } from "@/lib/sidebarMotion.ts";
import { useLeaveSettings } from "./settingsNavigation.ts";
import { SidebarFooter } from "./SidebarFooter.tsx";
import { handleDesktopDragDoubleClick } from "./WindowControls.tsx";

const LazySettingsSidebarNav = preloadableLazy(() =>
  import("@/components/settings/SettingsNav.tsx").then((m) => m.SettingsSidebarNav),
);

const prefetchSettingsNav = () => {
  void LazySettingsSidebarNav.preload();
};

interface SidebarBodyProps {
  readonly isSettings: boolean;
  readonly showLogo: boolean;
  readonly settingsSection: SectionId;
  readonly onCollapse: () => void;
  readonly onNewThread: () => void;
  readonly onSearch: () => void;
}

interface SidebarProps extends SidebarBodyProps {
  readonly open: boolean;
  readonly contentWidth: MotionValue<number>;
  readonly collapseProgress: MotionValue<number>;
}

/**
 * Everything inside the rail. It is memoized and takes no `open` prop, so collapsing or expanding
 * the rail never re-renders the thread list.
 */
const SidebarBody = memo(function SidebarBody({
  isSettings,
  showLogo,
  settingsSection,
  onCollapse,
  onNewThread,
  onSearch,
}: SidebarBodyProps) {
  const leaveSettings = useLeaveSettings();

  useEffect(() => preloadWhenIdle(LazySettingsSidebarNav), []);

  if (!isSettings) {
    return (
      <LiveSidebar
        showLogo={showLogo}
        onSearch={onSearch}
        onNewThread={onNewThread}
        onCollapse={onCollapse}
        onPrefetchSettings={prefetchSettingsNav}
      />
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col px-2 pt-[calc(0.5rem+1px)] pb-2">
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
      <SidebarFooter isSettings onPrefetchSettings={prefetchSettingsNav} />
    </div>
  );
});

export function Sidebar({ open, contentWidth, collapseProgress, ...body }: SidebarProps) {
  const contentOpacity = useTransform(collapseProgress, sidebarContentOpacity);
  const contentX = useTransform(collapseProgress, [SIDEBAR_CONTENT_FADE_START, 1], [0, -8]);
  const restVisibility = useTransform(collapseProgress, (p) => (p < 1 ? "visible" : "hidden"));

  return (
    <motion.div
      inert={!open}
      style={{
        width: contentWidth,
        opacity: contentOpacity,
        x: contentX,
        visibility: open ? "visible" : restVisibility,
      }}
      className="flex h-full shrink-0 flex-col"
    >
      <SidebarBody {...body} />
    </motion.div>
  );
}
