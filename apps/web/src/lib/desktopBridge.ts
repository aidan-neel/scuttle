import type { DesktopBridge } from "@scuttle/contracts";

declare global {
  interface Window {
    readonly scuttleDesktop?: DesktopBridge;
  }
}

export const getDesktopBridge = (): DesktopBridge | null => window.scuttleDesktop ?? null;

/** The server's URL inside the desktop app, or undefined in a browser, where it is the page origin. */
export const resolveDesktopServerUrl = async (): Promise<string | undefined> => {
  const bridge = getDesktopBridge();
  return bridge === null ? undefined : (await bridge.getDesktopInfo()).serverUrl;
};
