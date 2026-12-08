import {
  type DesktopPlatform,
  type DesktopWindowInsets,
  MAC_TRAFFIC_LIGHTS,
} from "@scuttle/contracts";
import type { CSSProperties } from "react";

export interface DesktopChromeFlags {
  readonly showWindowControls: boolean;
  readonly isMacInset: boolean;
  readonly showLogo: boolean;
}

export const resolveDesktopChromeFlags = (
  platform: DesktopPlatform | null,
  hasControlsApi: boolean,
): DesktopChromeFlags => ({
  showWindowControls: hasControlsApi && platform !== null && platform !== "darwin",
  isMacInset: platform === "darwin",
  showLogo: platform !== "darwin",
});

const COLLAPSED_CANVAS_EDGE_PX = 9;

export const desktopChromeVars = ({ showWindowControls, isMacInset }: DesktopChromeFlags) => ({
  "--desktop-controls-inset": showWindowControls ? "9.125rem" : "0px",
  "--desktop-controls-top-inset": showWindowControls ? "2.75rem" : "0px",
  "--desktop-mac-titlebar-height": isMacInset ? `${MAC_TRAFFIC_LIGHTS.centerY * 2}px` : "0px",
  "--desktop-mac-left-inset": isMacInset ? `${MAC_TRAFFIC_LIGHTS.reservedWidth}px` : "0px",
  "--desktop-mac-canvas-inset": isMacInset
    ? `${MAC_TRAFFIC_LIGHTS.reservedWidth - COLLAPSED_CANVAS_EDGE_PX}px`
    : "0px",
});

const insetPx = (value: number) => (value > 0 ? `${value}px` : undefined);

export const desktopChromeStyle = (
  flags: DesktopChromeFlags,
  insets: DesktopWindowInsets,
): CSSProperties =>
  ({
    ...desktopChromeVars(flags),
    paddingTop: insetPx(insets.top),
    paddingRight: insetPx(insets.right),
    paddingBottom: insetPx(insets.bottom),
    paddingLeft: insetPx(insets.left),
  }) as CSSProperties;
