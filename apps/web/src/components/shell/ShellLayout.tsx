import type { ThreadId } from "@scuttle/shared/ids";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { motion, useMotionValue } from "motion/react";
import {
  type ReactNode,
  type RefObject,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  type CaptainSettingsTarget,
  OpenCaptainSettingsContext,
} from "@/components/captains/integration/openCaptainSettings.ts";
import type { CaptainSettingsPane } from "@/components/captains/settings/index.ts";
import { DEFAULT_SECTION, parseSectionId } from "@/components/settings/sections.ts";
import { requestNeedsYouJump } from "@/components/inbox/needsYouJump.ts";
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
import { homeLocation, rootLocation } from "@/lib/workspaceScope.ts";
import { COMPOSER_ID } from "./composerIds.ts";
import { desktopChromeStyle } from "./desktopChromeVars.ts";
import { LazyCaptainSettings, LazyCreateAgentDialog, LazySearchDialog } from "./lazyDialogs.ts";
import { OpenCreateAgentContext } from "./openCreateAgent.ts";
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
  const hasRouteHeader =
    location.pathname.includes("/threads/") ||
    location.pathname.startsWith("/bots/") ||
    location.pathname.startsWith("/cloud/agents/") ||
    location.pathname === "/work" ||
    location.pathname === "/agents" ||
    location.pathname === "/issues" ||
    location.pathname === "/pulls" ||
    location.pathname === "/reviews" ||
    location.pathname === "/automations" ||
    location.pathname === "/skills" ||
    location.pathname === "/drive" ||
    location.pathname === "/settings/providers";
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
  const [createAgentOpen, setCreateAgentOpen] = useState(false);
  const [captainSettings, setCaptainSettings] = useState<CaptainSettingsTarget | null>(null);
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

  const openCreateAgent = useCallback(() => {
    setDrawerOpen(false);
    setCreateAgentOpen(true);
  }, []);

  const openCaptainSettings = useCallback(
    (threadId: ThreadId, pane: CaptainSettingsPane = "identity") => {
      setDrawerOpen(false);
      setCaptainSettings({ threadId, pane });
    },
    [],
  );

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

  const collapseRail = useCallback(() => rail.toggle(false), [rail.toggle]);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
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
      case "next-needs-you":
        if (otherDialogOpen()) break;
        setDrawerOpen(false);
        requestNeedsYouJump();
        if (location.pathname !== "/work") void navigate({ to: "/work" });
        break;
      case "toggle-settings":
        if (isSettings) {
          leaveSettingsRef.current?.();
        } else {
          void navigate({ to: "/settings/$section", params: { section: "general" } });
        }
        break;
      case "close-tab":
      case "cycle-tab":
      case "select-tab":
        break;
    }
  });

  return (
    <OpenCaptainSettingsContext value={openCaptainSettings}>
      <OpenCreateAgentContext value={openCreateAgent}>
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
            <div className="relative flex min-h-0 flex-1">
              {desktopChrome.isDesktop && (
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
                        onCollapse={closeDrawer}
                      />
                    </LazySidebarDrawer>
                  </Suspense>
                )
              ) : (
                <motion.aside
                  data-sidebar-rail=""
                  aria-label="Sidebar"
                  style={{ width: rail.frameWidth }}
                  className="relative hidden shrink-0 overflow-hidden md:block"
                >
                  <Sidebar
                    {...sidebarProps}
                    open={rail.open}
                    contentWidth={rail.contentWidth}
                    collapseProgress={rail.collapseProgress}
                    onCollapse={collapseRail}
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
              <main className="relative flex min-w-0 flex-1 flex-col md:pt-2 md:pr-2 md:pb-2">
                {desktopChrome.showWindowControls && (
                  <WindowControls maximized={desktopChrome.windowState.maximized} />
                )}
                {!isSettings && (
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
                        {...rootLocation()}
                        className="flex h-9 items-center rounded-control px-2 outline-none focus-visible:shadow-focus"
                      >
                        <ScuttleLogo className="text-fg" wordmark={false} />
                      </Link>
                    )}
                  </div>
                )}
                <div
                  data-workspace-canvas=""
                  className={cn(
                    "group/home relative isolate flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas md:rounded-canvas md:border md:border-canvas-edge",
                    // A conversation and its crew rail are two panels, so the canvas behind them draws nothing.
                    "has-[[data-crew-rail-area]]:border-transparent has-[[data-crew-rail-area]]:bg-transparent",
                  )}
                >
                  {desktopChrome.isDesktop && !hasRouteHeader && <DesktopDragStrip />}
                  {!hasRouteHeader && (
                    <ExpandSidebarButton className="absolute top-2 left-2.5 z-30" />
                  )}
                  {children}
                  <SelfDevStatusPill />
                  <GlobalVoiceIndicator />
                </div>
              </main>
            </div>
          </div>
          <LazyMount when={createAgentOpen} onDismiss={() => setCreateAgentOpen(false)}>
            <LazyCreateAgentDialog open={createAgentOpen} onOpenChange={setCreateAgentOpen} />
          </LazyMount>
          <LazyMount when={searchOpen} onDismiss={() => setSearchOpen(false)}>
            <LazySearchDialog open={searchOpen} onOpenChange={setSearchOpen} />
          </LazyMount>
          <LazyMount when={captainSettings !== null} onDismiss={() => setCaptainSettings(null)}>
            <LazyCaptainSettings
              target={captainSettings}
              onClose={() => setCaptainSettings(null)}
            />
          </LazyMount>
        </SidebarChromeProvider>
      </OpenCreateAgentContext>
    </OpenCaptainSettingsContext>
  );
}
