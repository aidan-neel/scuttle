import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { motion, useMotionValue } from "motion/react";
import { type ReactNode, type RefObject, useRef, useState } from "react";
import { DEFAULT_SECTION, parseSectionId } from "@/components/settings/sections.ts";
import { GlobalVoiceIndicator } from "@/components/speech/GlobalVoiceIndicator.tsx";
import { ScuttleLogo } from "@/components/ui/ScuttleLogo.tsx";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { isSettingsPath } from "@/lib/settingsReturn.ts";
import {
  NARROW_VIEWPORT_QUERY,
  OTHER_OPEN_DIALOG,
  toggleSidebarVisibility,
  useMediaQuery,
} from "@/lib/sidebarDrawer.ts";
import { sidebarRailWidth } from "@/lib/sidebarMotion.ts";
import { SIDEBAR } from "@/lib/sidebarWidth.ts";
import { cn } from "@/lib/utils.ts";
import { NEW_THREAD_LOCATION } from "@/lib/workspaceTabRestore.ts";
import { COMPOSER_ID } from "./composerIds.ts";
import { desktopChromeStyle } from "./desktopChromeVars.ts";
import { LazySearchDialog } from "./lazyDialogs.ts";
import { ResizeHandle } from "./ResizeHandle.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { ExpandSidebarButton, SidebarChromeProvider } from "./SidebarContext.tsx";
import { NarrowSidebarButton, SidebarDrawer } from "./SidebarDrawer.tsx";
import { useGlobalShortcuts } from "./useGlobalShortcuts.ts";
import { useSidebarGlide } from "./useSidebarGlide.ts";
import {
  DesktopDragStrip,
  handleDesktopDragDoubleClick,
  useDesktopChrome,
  WindowControls,
} from "./WindowControls.tsx";
import { type WorkspaceTabActions, WorkspaceTabBar } from "./WorkspaceTabBar.tsx";

/**
 * The sidebar, canvas and their layout state. It sits below the app's providers so a sidebar
 * toggle, a route change or a drag never re-renders them.
 */
export function ShellLayout({
  leaveSettingsRef,
  children,
}: {
  readonly leaveSettingsRef: RefObject<(() => void) | null>;
  readonly children: ReactNode;
}) {
  const desktopChrome = useDesktopChrome();
  const navigate = useNavigate();
  const location = useRouterState({ select: (state) => state.location });
  const isSettings = isSettingsPath(location.pathname);
  const [tabBarVisible, setTabBarVisible] = useState(false);
  const hasRouteHeader =
    tabBarVisible ||
    location.pathname.startsWith("/threads/") ||
    location.pathname.startsWith("/bots/") ||
    location.pathname === "/issues" ||
    location.pathname === "/pulls";
  const settingsPathSegment = location.pathname.startsWith("/settings/")
    ? location.pathname.slice("/settings/".length).split("/")[0]
    : undefined;
  const settingsSection = parseSectionId(settingsPathSegment) ?? DEFAULT_SECTION;

  const rail = useSidebarGlide();
  const isNarrow = useMediaQuery(NARROW_VIEWPORT_QUERY);
  const [drawerOpen, setDrawerOpen] = useState(false);
  if (!isNarrow && drawerOpen) setDrawerOpen(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [shellElement, setShellElement] = useState<HTMLDivElement | null>(null);
  const chromeStyle = desktopChromeStyle(desktopChrome, desktopChrome.windowState.insets);
  const drawerWidth = useMotionValue<number>(SIDEBAR.initial);
  const drawerProgress = useMotionValue(0);

  const toggleSidebar = (otherDialogOpen: boolean) => {
    const next = toggleSidebarVisibility(
      { railOpen: rail.open, drawerOpen },
      { isNarrow, otherDialogOpen },
    );
    setDrawerOpen(next.drawerOpen);
    if (next.railOpen !== rail.open) rail.toggle(next.railOpen);
  };

  const openSearch = () => {
    setDrawerOpen(false);
    setSearchOpen(true);
  };

  const tabActionsRef = useRef<WorkspaceTabActions | null>(null);

  const newThread = () => {
    void navigate({ ...NEW_THREAD_LOCATION, replace: location.pathname === "/" }).then(() =>
      document.getElementById(COMPOSER_ID)?.focus(),
    );
  };

  const sidebarProps = {
    isSettings,
    showLogo: desktopChrome.showLogo,
    settingsSection,
    onNewThread: newThread,
    onSearch: openSearch,
  };

  const otherDialogOpen = () => document.querySelector(OTHER_OPEN_DIALOG) !== null;

  useGlobalShortcuts(desktopChrome.isDesktop, (action) => {
    switch (action.kind) {
      case "toggle-search":
        if (!otherDialogOpen()) setDrawerOpen(false);
        setSearchOpen((prev) => !prev);
        break;
      case "toggle-sidebar":
        toggleSidebar(otherDialogOpen());
        break;
      case "new-thread":
        newThread();
        break;
      case "toggle-settings":
        if (isSettings) {
          leaveSettingsRef.current?.();
        } else {
          void navigate({ to: "/settings/$section", params: { section: "general" } });
        }
        break;
      case "close-tab":
        tabActionsRef.current?.closeActiveTab();
        break;
      case "cycle-tab":
        tabActionsRef.current?.cycleTab(action.delta);
        break;
      case "select-tab":
        tabActionsRef.current?.selectTab(action.index);
        break;
    }
  });

  return (
    <SidebarChromeProvider
      collapsed={!rail.open}
      progress={rail.collapseProgress}
      onExpand={() => rail.toggle(true)}
    >
      <div
        ref={setShellElement}
        style={chromeStyle}
        className="relative flex h-dvh overflow-x-clip bg-chrome text-fg"
      >
        {desktopChrome.isDesktop && (
          <div
            aria-hidden
            onDoubleClick={handleDesktopDragDoubleClick}
            className="desktop-drag absolute inset-x-0 top-0 z-20 hidden h-2 md:block"
          />
        )}
        {isNarrow ? (
          shellElement !== null && (
            <SidebarDrawer open={drawerOpen} onOpenChange={setDrawerOpen} container={shellElement}>
              <Sidebar
                {...sidebarProps}
                open
                contentWidth={drawerWidth}
                collapseProgress={drawerProgress}
                onCollapse={() => setDrawerOpen(false)}
              />
            </SidebarDrawer>
          )
        ) : (
          // No z-index here: the canvas paints over the rail and covers the sidebar as it glides.
          <aside
            data-sidebar-rail=""
            style={{ width: sidebarRailWidth(rail.width, !rail.open) }}
            className="relative hidden shrink-0 md:block"
          >
            <Sidebar
              {...sidebarProps}
              open={rail.open}
              contentWidth={rail.contentWidth}
              collapseProgress={rail.collapseProgress}
              onCollapse={() => rail.toggle(false)}
            />
            {rail.open && (
              <ResizeHandle
                width={rail.width}
                onResize={rail.resize}
                onResizeEnd={rail.commitWidth}
                onReset={rail.resetWidth}
              />
            )}
          </aside>
        )}
        <main className="relative flex min-w-0 flex-1 flex-col md:p-2 md:pl-0">
          {desktopChrome.showWindowControls && (
            <WindowControls maximized={desktopChrome.windowState.maximized} />
          )}
          {!isSettings && (
            <div
              onDoubleClick={handleDesktopDragDoubleClick}
              className="desktop-drag relative z-10 flex h-[max(2.75rem,var(--desktop-mac-titlebar-height))] shrink-0 items-center bg-sidebar pr-[calc(0.5rem+var(--desktop-controls-inset))] pl-[calc(0.5rem+var(--desktop-mac-left-inset))] shadow-[inset_0_-1px_0_rgb(0_0_0/55%),0_1px_0_var(--color-edge)] md:hidden"
            >
              <NarrowSidebarButton open={drawerOpen} onToggle={() => setDrawerOpen(!drawerOpen)} />
              {desktopChrome.showLogo && (
                <Link
                  tabIndex={0}
                  {...NEW_THREAD_LOCATION}
                  className="flex h-9 items-center rounded-control px-2 outline-none focus-visible:shadow-focus"
                >
                  <ScuttleLogo className="text-fg" />
                </Link>
              )}
            </div>
          )}
          <motion.div
            data-workspace-canvas=""
            style={rail.canvasStyle}
            className={cn(
              "relative isolate flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas md:rounded-canvas md:border md:border-canvas-edge md:shadow-(--shadow-canvas)",
              tabBarVisible && "[--workspace-tab-bar-height:2.75rem]",
            )}
          >
            <WorkspaceTabBar
              pathname={location.pathname}
              onNewThread={newThread}
              onVisibilityChange={setTabBarVisible}
              tabActionsRef={tabActionsRef}
            />
            {desktopChrome.isDesktop && !hasRouteHeader && <DesktopDragStrip />}
            {!hasRouteHeader && <ExpandSidebarButton className="absolute top-2 left-2.5 z-30" />}
            {children}
            <GlobalVoiceIndicator />
          </motion.div>
        </main>
      </div>
      <LazyMount when={searchOpen} onDismiss={() => setSearchOpen(false)}>
        <LazySearchDialog open={searchOpen} onOpenChange={setSearchOpen} />
      </LazyMount>
    </SidebarChromeProvider>
  );
}
