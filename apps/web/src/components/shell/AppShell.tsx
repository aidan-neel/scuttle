import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  type AnimationPlaybackControls,
  animate,
  motion,
  MotionConfig,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from "motion/react";
import {
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { SkulletProvider } from "skullet/react";
import { useTheme } from "@/components/settings/preferences.ts";
import { DEFAULT_SECTION, parseSectionId } from "@/components/settings/sections.ts";
import { GlobalVoiceIndicator } from "@/components/speech/GlobalVoiceIndicator.tsx";
import { VoiceQuickSetupDialog } from "@/components/speech/VoiceQuickSetupDialog.tsx";
import { ScuttleLogo } from "@/components/ui/ScuttleLogo.tsx";
import { forgetResolvedQuestionDraft } from "@/components/thread/questionDrafts.ts";
import { TooltipProvider } from "@/components/ui/Tooltip.tsx";
import {
  isEditableElement,
  isHistoryBackspace,
  resolveGlobalShortcut,
} from "@/lib/globalShortcuts.ts";
import { spring } from "@/lib/motion";
import { usePlatformEvents } from "@/lib/platformEvents.ts";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { isSettingsPath } from "@/lib/settingsReturn.ts";
import {
  NARROW_VIEWPORT_QUERY,
  OTHER_OPEN_DIALOG,
  toggleSidebarVisibility,
  useMediaQuery,
} from "@/lib/sidebarDrawer.ts";
import { sidebarFrameWidth } from "@/lib/sidebarMotion.ts";
import { focusGoesInert, focusShownSidebarToggle } from "@/lib/sidebarToggleFocus.ts";
import {
  clampSidebarWidth,
  readSidebarWidth,
  SIDEBAR,
  writeSidebarWidth,
} from "@/lib/sidebarWidth.ts";
import { SKULLET_REVEAL } from "@/lib/skeletonLayout.ts";
import { useServerConnection } from "@/lib/useServerConnection.ts";
import { cn } from "@/lib/utils.ts";
import { WorkspaceProvider } from "@/lib/workspace.tsx";
import { NEW_THREAD_LOCATION } from "@/lib/workspaceTabRestore.ts";
import { IS_MAC, VoiceProvider } from "@/speech/VoiceContext.tsx";
import { ResizeHandle } from "./ResizeHandle.tsx";
import { SearchDialog } from "./SearchDialog.tsx";
import { SettingsReturnBinding } from "./settingsNavigation.ts";
import { desktopChromeVars } from "./desktopChromeVars.ts";
import { Sidebar } from "./Sidebar.tsx";
import { SkillsOptInPrompt } from "./SkillsOptInToast.tsx";
import { ExpandSidebarButton, SidebarChromeProvider } from "./SidebarContext.tsx";
import { NarrowSidebarButton, SidebarDrawer } from "./SidebarDrawer.tsx";
import {
  DesktopDragStrip,
  handleDesktopDragDoubleClick,
  useDesktopChrome,
  WindowControls,
} from "./WindowControls.tsx";
import { WorkspaceHeaderProvider } from "./WorkspaceHeaderContext.tsx";
import { type WorkspaceTabActions, WorkspaceTabBar } from "./WorkspaceTabBar.tsx";

export const COMPOSER_ID = "composer-prompt";
export const agentComposerId = (agentId: string) => `composer-agent-${agentId}`;

type SkulletTheme = NonNullable<ComponentProps<typeof SkulletProvider>["theme"]>;

let cachedSkulletTheme: SkulletTheme | null = null;

const skulletTheme = (): SkulletTheme => {
  cachedSkulletTheme ??= {
    dark: { base: "rgb(255 255 255 / 0.07)", highlight: "rgb(255 255 255 / 0.16)" },
    light: { base: "rgb(15 23 42 / 0.06)", highlight: "rgb(15 23 42 / 0.13)" },
    radius: "0.375rem",
    animation: isSoftwareRenderer() ? "none" : "shimmer",
    speed: "fast",
  };
  return cachedSkulletTheme;
};

export function AppShell({ children }: { children: ReactNode }) {
  const connection = useServerConnection();
  const theme = useTheme();
  usePlatformEvents(forgetResolvedQuestionDraft);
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

  const [open, setOpen] = useState(true);
  const isNarrow = useMediaQuery(NARROW_VIEWPORT_QUERY);
  const [drawerOpen, setDrawerOpen] = useState(false);
  if (!isNarrow && drawerOpen) setDrawerOpen(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [shellElement, setShellElement] = useState<HTMLDivElement | null>(null);
  const { insets } = desktopChrome.windowState;
  const chromeStyle = {
    ...desktopChromeVars(desktopChrome),
    paddingTop: insets.top > 0 ? `${insets.top}px` : undefined,
    paddingRight: insets.right > 0 ? `${insets.right}px` : undefined,
    paddingBottom: insets.bottom > 0 ? `${insets.bottom}px` : undefined,
    paddingLeft: insets.left > 0 ? `${insets.left}px` : undefined,
  } as CSSProperties;

  const [width, setWidth] = useState(readSidebarWidth);
  const contentWidth = useMotionValue(width);
  const collapseProgress = useMotionValue(0);
  const frameWidth = useTransform(() =>
    sidebarFrameWidth(contentWidth.get(), collapseProgress.get()),
  );
  const drawerWidth = useMotionValue<number>(SIDEBAR.initial);
  const drawerProgress = useMotionValue(0);
  const reduceMotion = useReducedMotion() === true;

  const collapseAnimation = useRef<AnimationPlaybackControls | null>(null);

  const toggle = (next: boolean) => {
    const shown = next ? "collapse" : "expand";
    const handOffFocus = focusGoesInert(shown);
    flushSync(() => setOpen(next));
    // Motion shows the Expand sidebar button on its next frame, and a hidden button can't take focus.
    if (handOffFocus) requestAnimationFrame(() => focusShownSidebarToggle(shown));
    const target = next ? 0 : 1;
    collapseAnimation.current?.stop();
    collapseAnimation.current = null;
    if (reduceMotion) collapseProgress.jump(target);
    else collapseAnimation.current = animate(collapseProgress, target, spring.sidebar);
  };

  const resize = (next: number) => {
    const clamped = clampSidebarWidth(next);
    setWidth(clamped);
    contentWidth.set(clamped);
  };

  const resetWidth = () => {
    resize(SIDEBAR.initial);
    writeSidebarWidth(SIDEBAR.initial);
  };

  const toggleSidebar = (otherDialogOpen: boolean) => {
    const next = toggleSidebarVisibility(
      { railOpen: open, drawerOpen },
      { isNarrow, otherDialogOpen },
    );
    setDrawerOpen(next.drawerOpen);
    if (next.railOpen !== open) toggle(next.railOpen);
  };

  const openSearch = () => {
    setDrawerOpen(false);
    setSearchOpen(true);
  };

  const tabActionsRef = useRef<WorkspaceTabActions | null>(null);
  const leaveSettingsRef = useRef<(() => void) | null>(null);

  const newThread = () => {
    void navigate({ ...NEW_THREAD_LOCATION, replace: location.pathname === "/" }).then(() =>
      document.getElementById(COMPOSER_ID)?.focus(),
    );
  };

  const sidebarProps = {
    connection,
    isSettings,
    settingsSection,
    onNewThread: newThread,
    onSearch: openSearch,
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isHistoryBackspace(event)) {
        event.preventDefault();
        return;
      }

      const otherDialogOpen = document.querySelector(OTHER_OPEN_DIALOG) !== null;
      const action = resolveGlobalShortcut(event, {
        isMac: IS_MAC,
        isDesktop: desktopChrome.isDesktop,
        isEditableTarget: isEditableElement(event.target),
        hasOpenDialog: document.querySelector('[role="dialog"]') !== null,
      });
      if (action === null) return;
      if (action.kind === "focus-composer") {
        const composer = document.querySelector<HTMLElement>("[data-composer-input]");
        if (composer === null) return;
        event.preventDefault();
        composer.focus();
        return;
      }
      event.preventDefault();
      switch (action.kind) {
        case "toggle-search":
          if (!otherDialogOpen) setDrawerOpen(false);
          setSearchOpen((prev) => !prev);
          break;
        case "toggle-sidebar":
          toggleSidebar(otherDialogOpen);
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
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider>
        <SkulletProvider mode={theme.appearance} reveal={SKULLET_REVEAL} theme={skulletTheme()}>
          <WorkspaceProvider>
            <SettingsReturnBinding leaveRef={leaveSettingsRef} />
            <VoiceProvider>
              <WorkspaceHeaderProvider>
                <SidebarChromeProvider
                  collapsed={!open}
                  progress={collapseProgress}
                  onExpand={() => toggle(true)}
                >
                  <div
                    ref={setShellElement}
                    style={chromeStyle}
                    className="relative flex h-dvh bg-chrome text-fg"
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
                        <SidebarDrawer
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
                        </SidebarDrawer>
                      )
                    ) : (
                      <motion.aside
                        data-sidebar-rail=""
                        style={{ width: frameWidth }}
                        className="relative z-10 hidden shrink-0 overflow-x-clip md:block"
                      >
                        <Sidebar
                          {...sidebarProps}
                          open={open}
                          contentWidth={contentWidth}
                          collapseProgress={collapseProgress}
                          onCollapse={() => toggle(false)}
                        />
                        {open && (
                          <ResizeHandle
                            width={width}
                            onResize={resize}
                            onResizeEnd={() => writeSidebarWidth(contentWidth.get())}
                            onReset={resetWidth}
                          />
                        )}
                      </motion.aside>
                    )}
                    <main className="relative flex min-w-0 flex-1 flex-col md:p-2 md:pl-0">
                      {desktopChrome.showWindowControls && (
                        <WindowControls maximized={desktopChrome.windowState.maximized} />
                      )}
                      {!isSettings && (
                        <div
                          onDoubleClick={handleDesktopDragDoubleClick}
                          className="desktop-drag relative z-10 flex h-[max(2.75rem,calc(var(--desktop-mac-top-inset)+1.5rem))] shrink-0 items-center bg-sidebar pr-[calc(0.5rem+var(--desktop-controls-inset))] pl-[calc(0.5rem+var(--desktop-mac-left-inset))] shadow-[inset_0_-1px_0_rgb(0_0_0/55%),0_1px_0_var(--color-edge)] md:hidden"
                        >
                          <NarrowSidebarButton
                            open={drawerOpen}
                            onToggle={() => setDrawerOpen(!drawerOpen)}
                          />
                          <Link
                            tabIndex={0}
                            {...NEW_THREAD_LOCATION}
                            className="flex h-9 items-center rounded-control px-2 outline-none focus-visible:shadow-focus"
                          >
                            <ScuttleLogo className="text-fg" />
                          </Link>
                        </div>
                      )}
                      <div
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
                        {!hasRouteHeader && (
                          <ExpandSidebarButton className="absolute top-2 left-2.5 z-30" />
                        )}
                        {children}
                        <GlobalVoiceIndicator />
                      </div>
                    </main>
                  </div>
                  <SearchDialog open={searchOpen} onOpenChange={setSearchOpen} />
                </SidebarChromeProvider>
              </WorkspaceHeaderProvider>
              <VoiceQuickSetupDialog />
              <SkillsOptInPrompt />
            </VoiceProvider>
          </WorkspaceProvider>
        </SkulletProvider>
      </TooltipProvider>
    </MotionConfig>
  );
}
