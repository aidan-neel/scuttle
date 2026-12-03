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
import { SkulletProvider } from "skullet/react";
import { useTheme } from "@/components/settings/preferences.ts";
import { DEFAULT_SECTION, parseSectionId } from "@/components/settings/sections.ts";
import { GlobalVoiceIndicator } from "@/components/speech/GlobalVoiceIndicator.tsx";
import { VoiceQuickSetupDialog } from "@/components/speech/VoiceQuickSetupDialog.tsx";
import { ScuttleLogo } from "@/components/ui/ScuttleLogo.tsx";
import { TooltipProvider } from "@/components/ui/Tooltip.tsx";
import { isEditableElement, resolveGlobalShortcut } from "@/lib/globalShortcuts.ts";
import { spring } from "@/lib/motion";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { isSettingsPath } from "@/lib/settingsReturn.ts";
import { sidebarFrameWidth } from "@/lib/sidebarMotion.ts";
import {
  clampSidebarWidth,
  readSidebarWidth,
  SIDEBAR,
  writeSidebarWidth,
} from "@/lib/sidebarWidth.ts";
import { SKULLET_REVEAL } from "@/lib/skeletonLayout.ts";
import { useServerConnection } from "@/lib/useServerConnection.ts";
import { WorkspaceProvider } from "@/lib/workspace.tsx";
import { NEW_THREAD_LOCATION } from "@/lib/workspaceTabRestore.ts";
import { VoiceProvider } from "@/speech/VoiceContext.tsx";
import { ResizeHandle } from "./ResizeHandle.tsx";
import { SettingsReturnBinding } from "./settingsNavigation.ts";
import { Sidebar } from "./Sidebar.tsx";
import { ExpandSidebarButton, SidebarChromeProvider } from "./SidebarContext.tsx";
import {
  DesktopDragStrip,
  handleDesktopDragDoubleClick,
  useDesktopChrome,
  WindowControls,
} from "./WindowControls.tsx";
import { WorkspaceHeaderProvider } from "./WorkspaceHeaderContext.tsx";
import { type WorkspaceTabActions, WorkspaceTabBar } from "./WorkspaceTabBar.tsx";

export const COMPOSER_ID = "composer-prompt";

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent);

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
  const desktopChrome = useDesktopChrome();
  const navigate = useNavigate();
  const location = useRouterState({ select: (state) => state.location });
  const isSettings = isSettingsPath(location.pathname);
  const [tabBarVisible, setTabBarVisible] = useState(false);
  const hasRouteHeader =
    tabBarVisible ||
    location.pathname.startsWith("/threads/") ||
    location.pathname.startsWith("/bots/") ||
    location.pathname === "/issues";
  const settingsPathSegment = location.pathname.startsWith("/settings/")
    ? location.pathname.slice("/settings/".length).split("/")[0]
    : undefined;
  const settingsSection = parseSectionId(settingsPathSegment) ?? DEFAULT_SECTION;

  const [open, setOpen] = useState(true);
  const { insets } = desktopChrome.windowState;
  const chromeStyle = {
    "--desktop-controls-inset": desktopChrome.showWindowControls ? "9.125rem" : "0px",
    "--desktop-controls-top-inset": desktopChrome.showWindowControls ? "2.75rem" : "0px",
    "--desktop-mac-top-inset": desktopChrome.isMacInset ? "32px" : "0px",
    "--desktop-mac-left-inset": desktopChrome.isMacInset ? "64px" : "0px",
    ...(insets.top > 0 ? { paddingTop: `${insets.top}px` } : {}),
    ...(insets.right > 0 ? { paddingRight: `${insets.right}px` } : {}),
    ...(insets.bottom > 0 ? { paddingBottom: `${insets.bottom}px` } : {}),
    ...(insets.left > 0 ? { paddingLeft: `${insets.left}px` } : {}),
  } as CSSProperties;

  const [width, setWidth] = useState(readSidebarWidth);
  const contentWidth = useMotionValue(width);
  const collapseProgress = useMotionValue(0);
  const frameWidth = useTransform(() =>
    sidebarFrameWidth(contentWidth.get(), collapseProgress.get()),
  );
  const reduceMotion = useReducedMotion() === true;

  const collapseAnimation = useRef<AnimationPlaybackControls | null>(null);

  const toggle = (next: boolean) => {
    setOpen(next);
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

  const searchToggleRef = useRef<(() => void) | null>(null);
  const tabActionsRef = useRef<WorkspaceTabActions | null>(null);
  const leaveSettingsRef = useRef<(() => void) | null>(null);

  const newThread = () => {
    void navigate({ ...NEW_THREAD_LOCATION, replace: location.pathname === "/" }).then(() =>
      document.getElementById(COMPOSER_ID)?.focus(),
    );
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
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
          searchToggleRef.current?.();
          break;
        case "toggle-sidebar":
          toggle(!open);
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
                  <div style={chromeStyle} className="relative flex h-dvh bg-chrome text-fg">
                    {desktopChrome.isDesktop && (
                      <div
                        aria-hidden
                        onDoubleClick={handleDesktopDragDoubleClick}
                        className="desktop-drag absolute inset-x-0 top-0 z-20 hidden h-2 md:block"
                      />
                    )}
                    <motion.aside
                      style={{ width: frameWidth }}
                      className="relative z-10 hidden shrink-0 overflow-x-clip md:block"
                    >
                      <Sidebar
                        connection={connection}
                        open={open}
                        contentWidth={contentWidth}
                        collapseProgress={collapseProgress}
                        isSettings={isSettings}
                        settingsSection={settingsSection}
                        onCollapse={() => toggle(false)}
                        onNewThread={newThread}
                        searchToggleRef={searchToggleRef}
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
                    <main className="relative flex min-w-0 flex-1 flex-col md:p-2 md:pl-0">
                      {desktopChrome.showWindowControls && (
                        <WindowControls maximized={desktopChrome.windowState.maximized} />
                      )}
                      {!isSettings && (
                        <div
                          onDoubleClick={handleDesktopDragDoubleClick}
                          className="desktop-drag relative z-10 flex h-11 shrink-0 items-center bg-sidebar pr-[calc(0.5rem+var(--desktop-controls-inset))] pl-2 shadow-[inset_0_-1px_0_rgb(0_0_0/55%),0_1px_0_var(--color-edge)] md:hidden"
                        >
                          <Link
                            {...NEW_THREAD_LOCATION}
                            className="flex h-9 items-center rounded-control px-2 outline-none focus-visible:shadow-focus"
                          >
                            <ScuttleLogo className="text-fg" />
                          </Link>
                        </div>
                      )}
                      <div className="relative isolate flex min-h-0 flex-1 flex-col overflow-hidden bg-canvas md:rounded-canvas md:border md:border-canvas-edge md:shadow-(--shadow-canvas)">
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
                </SidebarChromeProvider>
              </WorkspaceHeaderProvider>
              <VoiceQuickSetupDialog />
            </VoiceProvider>
          </WorkspaceProvider>
        </SkulletProvider>
      </TooltipProvider>
    </MotionConfig>
  );
}
