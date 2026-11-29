import type { DesktopPlatform, DesktopWindowInsets, DesktopWindowState } from "@scuttle/contracts";
import { type MouseEvent, type ReactNode, useEffect, useState } from "react";
import { cn } from "@/lib/utils.ts";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";

const NO_DRAG_SELECTOR =
  '.desktop-no-drag, button, a, input, select, textarea, [role="button"], [role="tab"]';

export const handleDesktopDragDoubleClick = (event: MouseEvent<HTMLElement>): void => {
  const bridge = getDesktopBridge();
  if (bridge?.toggleMaximizeWindow === undefined) return;
  const target = event.target;
  if (target instanceof Element && target.closest(NO_DRAG_SELECTOR) !== null) {
    return;
  }
  void bridge.toggleMaximizeWindow();
};

const ZERO_INSETS: DesktopWindowInsets = { top: 0, right: 0, bottom: 0, left: 0 };
const INITIAL_WINDOW_STATE: DesktopWindowState = { maximized: false, insets: ZERO_INSETS };

const isSameWindowState = (a: DesktopWindowState, b: DesktopWindowState): boolean =>
  a.maximized === b.maximized &&
  a.insets.top === b.insets.top &&
  a.insets.right === b.insets.right &&
  a.insets.bottom === b.insets.bottom &&
  a.insets.left === b.insets.left;

export interface DesktopChromeState {
  readonly isDesktop: boolean;
  readonly platform: DesktopPlatform | null;
  readonly showWindowControls: boolean;
  readonly isMacInset: boolean;
  readonly windowState: DesktopWindowState;
}

export function useDesktopChrome(): DesktopChromeState {
  const bridge = getDesktopBridge();
  const [platform, setPlatform] = useState<DesktopPlatform | null>(bridge?.info?.platform ?? null);
  const [windowState, setWindowState] = useState<DesktopWindowState>(INITIAL_WINDOW_STATE);

  useEffect(() => {
    if (bridge === null) return;
    let active = true;
    const updateWindowState = (next: DesktopWindowState) => {
      if (!active) return;
      setWindowState((prev) => (isSameWindowState(prev, next) ? prev : next));
    };

    if (bridge.info === undefined) {
      void bridge.getDesktopInfo().then((info) => {
        if (active) setPlatform(info.platform);
      });
    }

    if (bridge.onWindowStateChange !== undefined) {
      const unsubscribe = bridge.onWindowStateChange(updateWindowState);
      return () => {
        active = false;
        unsubscribe();
      };
    }

    void bridge.getWindowState?.().then(updateWindowState);
    return () => {
      active = false;
    };
  }, [bridge]);

  const isDesktop = bridge !== null;
  const hasControlsApi =
    bridge !== null &&
    typeof bridge.minimizeWindow === "function" &&
    typeof bridge.toggleMaximizeWindow === "function" &&
    typeof bridge.closeWindow === "function";

  return {
    isDesktop,
    platform,
    showWindowControls: hasControlsApi && platform !== null && platform !== "darwin",
    isMacInset: isDesktop && platform === "darwin",
    windowState,
  };
}

export function DesktopDragStrip() {
  const bridge = getDesktopBridge();
  if (bridge === null) return null;

  return (
    <div
      aria-hidden
      onDoubleClick={() => {
        void bridge.toggleMaximizeWindow?.();
      }}
      className="desktop-drag absolute inset-x-0 top-0 z-20 h-11"
    />
  );
}

const CONTROL_FILL = {
  neutral: "group-hover/wc:bg-fg/[0.06] group-hover/wc:text-fg group-active/wc:bg-fg/[0.1]",
  close:
    "group-hover/wc:bg-[#c42b1c] group-hover/wc:text-white group-active/wc:bg-[#b22719] md:rounded-tr-[calc(var(--radius-canvas)-1px)]",
} as const;

function WindowControlButton({
  label,
  tone,
  onClick,
  children,
}: {
  readonly label: string;
  readonly tone: keyof typeof CONTROL_FILL;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Tooltip content={label} side="bottom">
      <button
        type="button"
        aria-label={label}
        onClick={onClick}
        className={cn(
          "group/wc flex h-full w-[2.875rem] cursor-pointer text-fg-muted outline-none md:pt-[calc(0.5rem+1px)]",
          tone === "close" && "md:w-[calc(3.375rem+1px)] md:pr-[calc(0.5rem+1px)]",
        )}
      >
        <span
          className={cn(
            "flex size-full items-center justify-center transition-colors duration-(--dur-hover) ease-hover group-focus-visible/wc:shadow-focus",
            CONTROL_FILL[tone],
          )}
        >
          {children}
        </span>
      </button>
    </Tooltip>
  );
}

export function WindowControls({ maximized }: { readonly maximized: boolean }) {
  const bridge = getDesktopBridge();
  if (bridge === null) return null;

  return (
    <div
      role="group"
      aria-label="Window controls"
      className="desktop-no-drag absolute top-0 right-0 z-40 flex h-11 items-stretch md:h-[calc(3.25rem+1px)]"
    >
      <WindowControlButton
        label="Minimize"
        tone="neutral"
        onClick={() => void bridge.minimizeWindow?.()}
      >
        <svg aria-hidden viewBox="0 0 10 10" fill="none" className="size-2.5">
          <path d="M1 5.5H9" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      </WindowControlButton>
      <WindowControlButton
        label={maximized ? "Restore" : "Maximize"}
        tone="neutral"
        onClick={() => void bridge.toggleMaximizeWindow?.()}
      >
        {maximized ? (
          <svg aria-hidden viewBox="0 0 10 10" fill="none" className="size-2.5">
            <path d="M2.5 3.5V1.5H8.5V7.5H6.5" stroke="currentColor" strokeWidth="1.2" />
            <rect x="1.5" y="3.5" width="5" height="5" stroke="currentColor" strokeWidth="1.2" />
          </svg>
        ) : (
          <svg aria-hidden viewBox="0 0 10 10" fill="none" className="size-2.5">
            <rect x="1.5" y="1.5" width="7" height="7" stroke="currentColor" strokeWidth="1.2" />
          </svg>
        )}
      </WindowControlButton>
      <WindowControlButton label="Close" tone="close" onClick={() => void bridge.closeWindow?.()}>
        <svg aria-hidden viewBox="0 0 10 10" fill="none" className="size-2.5">
          <path
            d="M1.5 1.5L8.5 8.5M8.5 1.5L1.5 8.5"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
          />
        </svg>
      </WindowControlButton>
    </div>
  );
}
