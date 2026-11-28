export interface BridgePreloadOptions {
  readonly platform: "darwin" | "linux" | "win32";
  readonly appVersion: string;
  readonly serverUrl: string;
  readonly initialMaximized?: boolean;
}

export const resolveDesktopPlatform = (raw: string): "darwin" | "linux" | "win32" => {
  if (raw === "darwin" || raw === "win32") {
    return raw;
  }
  return "linux";
};

export const buildDesktopBridgePreload = (options: BridgePreloadOptions): string => {
  const payload = JSON.stringify({
    platform: options.platform,
    appVersion: options.appVersion,
    serverUrl: options.serverUrl,
  });
  const initialMaximized = options.initialMaximized === true;
  return `(() => {
    const info = Object.freeze(${payload});
    const zeroInsets = { top: 0, right: 0, bottom: 0, left: 0 };
    let windowState = { maximized: ${initialMaximized}, insets: zeroInsets };
    let synced = false;
    const listeners = new Set();

    const clampInset = (value) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

    const postToHost = (message) => {
      if (typeof window.__electrobunSendToHost === "function") {
        window.__electrobunSendToHost(message);
        return true;
      }
      return false;
    };

    Object.defineProperty(window, "__scuttleDesktopEmit", {
      value: (event) => {
        if (!event || typeof event !== "object") return;
        if (event.kind === "window-state" && typeof event.maximized === "boolean") {
          const wasSynced = synced;
          synced = true;
          const rawInsets = event.insets && typeof event.insets === "object" ? event.insets : zeroInsets;
          const nextMaximized = event.maximized;
          const nextTop = clampInset(rawInsets.top);
          const nextRight = clampInset(rawInsets.right);
          const nextBottom = clampInset(rawInsets.bottom);
          const nextLeft = clampInset(rawInsets.left);
          if (
            wasSynced &&
            windowState.maximized === nextMaximized &&
            windowState.insets.top === nextTop &&
            windowState.insets.right === nextRight &&
            windowState.insets.bottom === nextBottom &&
            windowState.insets.left === nextLeft
          ) {
            return;
          }
          windowState = {
            maximized: nextMaximized,
            insets: {
              top: nextTop,
              right: nextRight,
              bottom: nextBottom,
              left: nextLeft,
            },
          };
          for (const listener of listeners) {
            try {
              listener(windowState);
            } catch {}
          }
        }
      },
      configurable: false,
      enumerable: false,
      writable: false,
    });

    Object.defineProperty(window, "scuttleDesktop", {
      value: Object.freeze({
        info,
        getDesktopInfo: () => Promise.resolve(info),
        openExternal: (url) => {
          if (!postToHost({ kind: "open-external", url })) {
            window.open(url, "_blank", "noopener,noreferrer");
          }
          return Promise.resolve();
        },
        minimizeWindow: () => {
          postToHost({ kind: "window.minimize" });
          return Promise.resolve();
        },
        toggleMaximizeWindow: () => {
          postToHost({ kind: "window.toggleMaximize" });
          return Promise.resolve();
        },
        closeWindow: () => {
          postToHost({ kind: "window.close" });
          return Promise.resolve();
        },
        getWindowState: () => {
          if (!synced) {
            postToHost({ kind: "window.sync" });
          }
          return Promise.resolve(windowState);
        },
        onWindowStateChange: (listener) => {
          listeners.add(listener);
          if (synced) {
            try {
              listener(windowState);
            } catch {}
          } else {
            postToHost({ kind: "window.sync" });
          }
          return () => {
            listeners.delete(listener);
          };
        },
      }),
      configurable: false,
      enumerable: false,
      writable: false,
    });
  })();`;
};
