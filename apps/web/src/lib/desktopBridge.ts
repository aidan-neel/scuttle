import type { DesktopBridge, LensOverlayBridge } from "@scuttle/contracts";

declare global {
  interface Window {
    readonly scuttleDesktop?: DesktopBridge;
    readonly scuttleLens?: LensOverlayBridge;
  }
}

export const getDesktopBridge = (): DesktopBridge | null => window.scuttleDesktop ?? null;

export const getLensOverlayBridge = (): LensOverlayBridge | null =>
  typeof window === "undefined" ? null : (window.scuttleLens ?? null);

/** The server's URL inside the desktop app, or undefined in a browser, where it is the page origin. */
export const resolveDesktopServerUrl = async (): Promise<string | undefined> => {
  const bridge = getDesktopBridge();
  if (bridge === null) return undefined;
  return bridge.info?.serverUrl || (await bridge.getDesktopInfo()).serverUrl;
};
