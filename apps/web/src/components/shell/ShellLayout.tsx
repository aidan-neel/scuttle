import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { motion, useMotionValue } from "motion/react";
import {
  type ReactNode,
  type RefObject,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { DEFAULT_SECTION, parseSectionId } from "@/components/settings/sections.ts";
import { NewThreadTransition } from "@/components/home/NewThreadTransition.tsx";
import { GlobalVoiceIndicator } from "@/components/speech/GlobalVoiceIndicator.tsx";
import { ScuttleLogo } from "@/components/ui/ScuttleLogo.tsx";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { preloadableLazy } from "@/components/ui/preloadableLazy.ts";
import { isSettingsPath } from "@/lib/settingsReturn.ts";
import {
  NARROW_VIEWPORT_QUERY,
  OTHER_OPEN_DIALOG,
  toggleSidebarVisibility,
  useMediaQuery,
} from "@/lib/sidebarDrawer.ts";
import { SIDEBAR } from "@/lib/sidebarWidth.ts";
import { cn } from "@/lib/utils.ts";
import { homeLocation, masterHomeLocation } from "@/lib/workspaceScope.ts";
import { COMPOSER_ID } from "./composerIds.ts";
import { desktopChromeStyle } from "./desktopChromeVars.ts";
import { LazySearchDialog } from "./lazyDialogs.ts";
import { ResizeHandle } from "./ResizeHandle.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { NarrowSidebarButton } from "./NarrowSidebarButton.tsx";
import { SelfDevStatusPill } from "./SelfDevStatusPill.tsx";
import { ExpandSidebarButton, SidebarChromeProvider } from "./SidebarContext.tsx";
import { useGlobalShortcuts } from "./useGlobalShortcuts.ts";
import { useSidebarGlide } from "./useSidebarGlide.ts";
import {
  DesktopDragStrip,
  handleDesktopDragDoubleClick,
  useDesktopChrome,
  WindowControls,
} from "./WindowControls.tsx";
import { type WorkspaceTabActions, WorkspaceTabBar } from "./WorkspaceTabBar.tsx";

// Narrow viewports only: a desktop session never loads `@base-ui/react/drawer` for the drawer.
const LazySidebarDrawer = preloadableLazy(() =>
  import("./SidebarDrawer.tsx").then((module) => module.SidebarDrawer),
);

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
  const [titleBar, setTitleBar] = useState<HTMLElement | null>(null);
  const tabBarVisible = titleBar !== null;
  const hasRouteHeader =
    tabBarVisible ||
    location.pathname.includes("/threads/") ||
    location.pathname.startsWith("/bots/") ||
    location.pathname.startsWith("/cloud/agents/") ||
    location.pathname === "/issues" ||
    location.pathname === "/pulls" ||
    location.pathname === "/skills";
  const settingsPathSegment = location.pathname.startsWith("/settings/")
    ? location.pathname.slice("/settings/".length).split("/")[0]
    : undefined;
  const settingsSection = parseSectionId(settingsPathSegment) ?? DEFAULT_SECTION;

  const rail = useSidebarGlide();
  const isNarrow = useMediaQuery(NARROW_VIEWPORT_QUERY);
  useEffect(() => {
    if (isNarrow) void LazySidebarDrawer.preload();
  }, [isNarrow]);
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

  const openSearch = useCallback(() => {
    setDrawerOpen(false);
    setSearchOpen(true);
  }, []);

  const tabActionsRef = useRef<WorkspaceTabActions | null>(null);

  const newThread = () => {
    void navigate({ ...homeLocation(), replace: location.pathname === "/" }).then(() =>
      document.getElementById(COMPOSER_ID)?.focus(),
    );
  };

  const sidebarProps = useMemo(
    () => ({
      isSettings,
      showLogo: desktopChrome.showLogo,
      settingsSection,
      onNewThread: newThread,
      onSearch: openSearch,
    }),
    [desktopChrome.showLogo, isSettings, newThread, openSearch, settingsSection],
  );

  const expandSidebar = useCallback(() => rail.toggle(true), [rail.toggle]);
  const sidebarChrome = useMemo(
    () => ({
      collapsed: !rail.open,
      progress: rail.collapseProgress,
      onExpand: expandSidebar,
    }),
    [expandSidebar, rail.collapseProgress, rail.open],
  );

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
      collapsed={sidebarChrome.collapsed}
      progress={sidebarChrome.progress}
      onExpand={sidebarChrome.onExpand}
    >
      <div
        ref={setShellElement}
        style={chromeStyle}
        className="relative flex h-dvh flex-col overflow-x-clip bg-chrome text-fg"
      >
        <WorkspaceTabBar
          pathname={location.pathname}
          onNewThread={newThread}
          titleBarRef={setTitleBar}
          tabActionsRef={tabActionsRef}
          chrome={desktopChrome}
          sidebar={
            isNarrow
              ? drawerOpen
                ? "drawer-open"
                : "drawer-closed"
              : rail.open
                ? "expanded"
                : "collapsed"
          }
          onToggleSidebar={() => toggleSidebar(otherDialogOpen())}
        />
        <div className="relative flex min-h-0 flex-1">
          {desktopChrome.isDesktop && !tabBarVisible && (
            <div
              aria-hidden
              onDoubleClick={handleDesktopDragDoubleClick}
              className="desktop-drag absolute inset-x-0 top-0 z-20 hidden h-2 md:block"
            />
          )}
          {isNarrow ? (
            shellElement !== null && (
              <Suspense fallback={null}>
                <LazySidebarDrawer
                  open={drawerOpen}
                  onOpenChange={setDrawerOpen}
                  container={shellElement}
                >
                  <Sidebar
                    {...sidebarProps}
                    open
                    contentWidth={drawerWidth}
                    collapseProgress={drawerProgress}
                    onCollapse={() => setDrawerOpen(false)}
                  />
                </LazySidebarDrawer>
              </Suspense>
            )
          ) : (
            <motion.aside
              data-sidebar-rail=""
              style={{ width: rail.frameWidth }}
              className="relative hidden shrink-0 overflow-hidden md:block"
            >
              <Sidebar
                {...sidebarProps}
                belowTitleBar={tabBarVisible}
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
            </motion.aside>
          )}
          <main
            className={cn(
              "relative flex min-w-0 flex-1 flex-col md:pr-2 md:pb-2",
              !tabBarVisible && "md:pt-2",
            )}
          >
            {desktopChrome.showWindowControls && !tabBarVisible && (
              <WindowControls maximized={desktopChrome.windowState.maximized} />
            )}
            {!isSettings && !tabBarVisible && (
              <div
                onDoubleClick={handleDesktopDragDoubleClick}
                className="desktop-drag relative z-10 flex h-[max(2.75rem,var(--desktop-mac-titlebar-height))] shrink-0 items-center border-b border-edge bg-sidebar pr-[calc(0.5rem+var(--desktop-controls-inset))] pl-[calc(0.5rem+var(--desktop-mac-left-inset))] md:hidden"
              >
                <NarrowSidebarButton
                  open={drawerOpen}
                  onToggle={() => setDrawerOpen(!drawerOpen)}
                />
                {desktopChrome.showLogo && (
                  <Link
                    tabIndex={0}
                    {...masterHomeLocation()}
                    className="flex h-9 items-center rounded-control px-2 outline-none focus-visible:shadow-focus"
                  >
                    <ScuttleLogo className="text-fg" wordmark={false} />
                  </Link>
                )}
              </div>
            )}
            <div
              data-workspace-canvas=""
              className="group/home relative isolate flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas md:rounded-canvas md:border md:border-canvas-edge"
            >
              {desktopChrome.isDesktop && !hasRouteHeader && <DesktopDragStrip />}
              {!hasRouteHeader && <ExpandSidebarButton className="absolute top-2 left-2.5 z-30" />}
              <NewThreadTransition pathname={location.pathname}>{children}</NewThreadTransition>
              <SelfDevStatusPill />
              <GlobalVoiceIndicator />
            </div>
          </main>
        </div>
      </div>
      <LazyMount when={searchOpen} onDismiss={() => setSearchOpen(false)}>
        <LazySearchDialog open={searchOpen} onOpenChange={setSearchOpen} />
      </LazyMount>
    </SidebarChromeProvider>
  );
}
