import type { DesktopPlatform } from "@scuttle/contracts";

export interface DesktopChromeFlags {
  readonly showWindowControls: boolean;
  readonly isMacInset: boolean;
}

export const resolveDesktopChromeFlags = (
  platform: DesktopPlatform | null,
  hasControlsApi: boolean,
): DesktopChromeFlags => ({
  showWindowControls: hasControlsApi && platform !== null && platform !== "darwin",
  isMacInset: platform === "darwin",
});

export const desktopChromeVars = ({ showWindowControls, isMacInset }: DesktopChromeFlags) => ({
  "--desktop-controls-inset": showWindowControls ? "9.125rem" : "0px",
  "--desktop-controls-top-inset": showWindowControls ? "2.75rem" : "0px",
  "--desktop-mac-top-inset": isMacInset ? "32px" : "0px",
  "--desktop-mac-left-inset": isMacInset ? "80px" : "0px",
});
