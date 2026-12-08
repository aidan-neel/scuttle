import type { DesktopReleaseTrack, DesktopRuntimeState } from "@scuttle/contracts";
import { hideLinkStatusBar } from "./linkStatusBar.ts";

interface BridgePreloadOptions {
  readonly platform: "darwin" | "linux" | "win32";
  readonly appVersion: string;
  readonly serverUrl: string;
  readonly initialMaximized?: boolean;
  readonly channel?: string;
  readonly track?: DesktopReleaseTrack;
  readonly initialRuntimeState?: DesktopRuntimeState;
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
  const initialUpdateState = JSON.stringify({
    status: "idle",
    currentVersion: options.appVersion,
    channel: options.channel ?? "stable",
    track: options.track ?? "stable",
    canAutoUpdate: false,
  });
  const initialMaximized = options.initialMaximized === true;
  const initialRuntimeState = JSON.stringify(
    options.initialRuntimeState ?? {
      mode: "local",
      activeMode: "local",
      preferredWslDistro: null,
      activeWslDistro: null,
      availableDistros: [],
      wslAvailable: false,
      switching: false,
      error: null,
    },
  );
  const linkStatusBarGuard =
    options.platform === "win32"
      ? `if (window.document) {
      (${hideLinkStatusBar.toString()})(window, {
        openExternal: window.scuttleDesktop.openExternal,
        navigate: (href) => window.__scuttleDesktopEmit({ kind: "navigate", href }),
      });
    }`
      : "";
  return `(() => {
    const rawInfo = ${payload};
    const resolvedServerUrl =
      rawInfo.serverUrl &&
      typeof window !== "undefined" &&
      window.location &&
      /^https?:$/i.test(window.location.protocol)
        ? window.location.origin
        : rawInfo.serverUrl;
    const info = Object.freeze({ ...rawInfo, serverUrl: resolvedServerUrl });
    const zeroInsets = { top: 0, right: 0, bottom: 0, left: 0 };
    let windowState = { maximized: ${initialMaximized}, insets: zeroInsets };
    let updateState = ${initialUpdateState};
    let runtimeState = ${initialRuntimeState};
    let synced = false;
    let updateSynced = false;
    let runtimeSynced = ${options.initialRuntimeState !== undefined};
    let reqSeq = 0;
    const listeners = new Set();
    const updateListeners = new Set();
    const runtimeListeners = new Set();
    const voiceHotkeyListeners = new Set();
    const navigateListeners = new Set();
    const beforeQuitListeners = new Set();
    const pendingReplies = new Map();

    const clampInset = (value) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

    const postToHost = (message) => {
      if (typeof window.__electrobunSendToHost === "function") {
        window.__electrobunSendToHost(message);
        return true;
      }
      return false;
    };

    let rendererErrorWindowStart = 0;
    let rendererErrorCount = 0;
    const reportRendererError = (source, error, fallbackMessage) => {
      const now = Date.now();
      if (now - rendererErrorWindowStart > 60000) {
        rendererErrorWindowStart = now;
        rendererErrorCount = 0;
      }
      if (rendererErrorCount >= 20) return;
      rendererErrorCount += 1;
      const clip = (value) => String(value).slice(0, 8000);
      const message = error && typeof error === "object" && "message" in error ? error.message : (error ?? fallbackMessage);
      const stack = error && typeof error === "object" && typeof error.stack === "string" ? clip(error.stack) : null;
      try {
        postToHost({ kind: "renderer.error", report: { source, message: clip(message ?? "Unknown error"), stack, url: clip((window.location?.origin ?? "") + (window.location?.pathname ?? "")).slice(0, 2048) } });
      } catch {}
    };
    if (typeof window.addEventListener === "function") {
      window.addEventListener("error", (event) => reportRendererError("error", event.error, event.message));
      window.addEventListener("unhandledrejection", (event) => reportRendererError("unhandledrejection", event.reason, "Unhandled promise rejection"));
    }

    const callHostRequest = (prefix, kind, payload, fallback, timeoutMs) => new Promise((resolve, reject) => {
      const requestId = prefix + "-" + (++reqSeq);
      const settleWithoutReply = (reason) => {
        if (fallback === undefined) {
          reject(new Error(reason));
          return;
        }
        resolve(typeof fallback === "function" ? fallback() : fallback);
      };
      const timer = setTimeout(() => {
        pendingReplies.delete(requestId);
        settleWithoutReply("The desktop app did not answer " + kind + " in time.");
      }, timeoutMs);
      pendingReplies.set(requestId, {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (err) => { clearTimeout(timer); reject(err); },
        fallback,
      });
      if (!postToHost({ kind, requestId, ...payload })) {
        clearTimeout(timer);
        pendingReplies.delete(requestId);
        settleWithoutReply("The desktop app bridge is not available for " + kind + ".");
      }
    });

    const updaterTimeouts = { "updater.check": 30000, "updater.download": 600000, "updater.apply": 120000, "updater.setTrack": 30000 };
    const callUpdater = (kind, payload = {}) => callHostRequest("upd", kind, payload, () => updateState, updaterTimeouts[kind] ?? 30000);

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
          return;
        }
        if (event.kind === "update-state" && event.state && typeof event.state === "object") {
          updateSynced = true;
          updateState = event.state;
          for (const listener of updateListeners) {
            try {
              listener(updateState);
            } catch {}
          }
          return;
        }
        if (event.kind === "updater-reply" && typeof event.requestId === "string") {
          const waiter = pendingReplies.get(event.requestId);
          if (!waiter) return;
          pendingReplies.delete(event.requestId);
          if (typeof event.error === "string" && event.error.length > 0) {
            waiter.reject(new Error(event.error));
          } else {
            if (event.state && typeof event.state === "object") {
              updateSynced = true;
              updateState = event.state;
            }
            waiter.resolve(event.state ?? updateState);
          }
          return;
        }
        if (event.kind === "voice-shortcut-reply" && typeof event.requestId === "string") {
          const waiter = pendingReplies.get(event.requestId);
          if (!waiter) return;
          pendingReplies.delete(event.requestId);
          if (typeof event.error === "string" && event.error.length > 0) {
            waiter.reject(new Error(event.error));
          } else {
            waiter.resolve(event.result ?? { registered: false, accelerator: null });
          }
          return;
        }
        if (event.kind === "file-save-reply" && typeof event.requestId === "string") {
          const waiter = pendingReplies.get(event.requestId);
          if (!waiter) return;
          pendingReplies.delete(event.requestId);
          if (event.saved && typeof event.saved === "object" && typeof event.saved.path === "string") {
            waiter.resolve(event.saved);
          } else {
            const message = typeof event.error === "string" && event.error.length > 0
              ? event.error
              : "The desktop app could not save the file.";
            waiter.reject(new Error(message));
          }
          return;
        }
        if (event.kind === "voice-hotkey" && event.event && typeof event.event === "object") {
          for (const listener of voiceHotkeyListeners) {
            try {
              listener(event.event);
            } catch {}
          }
          return;
        }
        if (event.kind === "before-quit") {
          for (const listener of beforeQuitListeners) {
            try {
              listener();
            } catch {}
          }
          return;
        }
        if (event.kind === "navigate" && typeof event.href === "string") {
          for (const listener of navigateListeners) {
            try {
              listener(event.href);
            } catch {}
          }
          return;
        }
        if (event.kind === "runtime-state" && event.state && typeof event.state === "object") {
          runtimeSynced = true;
          runtimeState = event.state;
          for (const listener of runtimeListeners) {
            try {
              listener(runtimeState);
            } catch {}
          }
          return;
        }
        if (event.kind === "runtime-reply" && typeof event.requestId === "string") {
          const waiter = pendingReplies.get(event.requestId);
          if (!waiter) return;
          pendingReplies.delete(event.requestId);
          if (typeof event.error === "string" && event.error.length > 0) {
            waiter.reject(new Error(event.error));
          } else {
            if (event.state && typeof event.state === "object") {
              runtimeSynced = true;
              runtimeState = event.state;
            }
            waiter.resolve(event.state ?? runtimeState);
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
        saveFile: (input) => {
          const fileName = input && typeof input.fileName === "string" ? input.fileName : "";
          const base64 = input && typeof input.base64 === "string" ? input.base64 : "";
          return callHostRequest("save", "file.save", { fileName, base64 }, undefined, 60000);
        },
        minimizeWindow: () => {
          postToHost({ kind: "window.minimize" });
          return Promise.resolve();
        },
        toggleMaximizeWindow: () => {
          postToHost({ kind: "window.toggleMaximize" });
          return Promise.resolve();
        },
        endWindowMove: () => {
          const internal = window.__electrobunInternalBridge;
          if (internal && typeof window.__electrobunWindowId === "number") {
            const stop = { type: "message", id: "stopWindowMove", payload: { id: window.__electrobunWindowId } };
            internal.postMessage(JSON.stringify([JSON.stringify(stop)]));
          }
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
        getUpdateState: () => {
          if (!updateSynced) {
            postToHost({ kind: "updater.sync" });
          }
          return Promise.resolve(updateState);
        },
        checkForDesktopUpdate: () => callUpdater("updater.check"),
        downloadDesktopUpdate: () => callUpdater("updater.download"),
        applyDesktopUpdate: () => callUpdater("updater.apply").then(() => undefined),
        setUpdateTrack: (track) => callUpdater("updater.setTrack", { track }),
        onUpdateStateChange: (listener) => {
          updateListeners.add(listener);
          if (updateSynced) {
            try {
              listener(updateState);
            } catch {}
          } else {
            postToHost({ kind: "updater.sync" });
          }
          return () => {
            updateListeners.delete(listener);
          };
        },
        setVoiceGlobalShortcut: (input) => {
          const enabled = Boolean(input && input.enabled);
          const accelerator = input && typeof input.accelerator === "string" ? input.accelerator : null;
          return callHostRequest(
            "voice",
            "voice.setGlobalShortcut",
            { enabled, accelerator },
            { registered: false, accelerator: null },
            10000,
          );
        },
        onVoiceHotkey: (listener) => {
          voiceHotkeyListeners.add(listener);
          return () => {
            voiceHotkeyListeners.delete(listener);
          };
        },
        onNavigate: (listener) => {
          navigateListeners.add(listener);
          return () => {
            navigateListeners.delete(listener);
          };
        },
        onBeforeQuit: (listener) => {
          beforeQuitListeners.add(listener);
          return () => {
            beforeQuitListeners.delete(listener);
          };
        },
        setVoiceHudState: (state) => {
          postToHost({ kind: "voice.hud", state });
          return Promise.resolve();
        },
        getRuntimeState: () => {
          if (!runtimeSynced) {
            postToHost({ kind: "runtime.sync" });
          }
          return Promise.resolve(runtimeState);
        },
        setRuntimePreference: (input) => {
          const mode = input && input.mode === "wsl" ? "wsl" : "local";
          const wslDistro = input && typeof input.wslDistro === "string" ? input.wslDistro : null;
          return callHostRequest(
            "rt",
            "runtime.set",
            { mode, wslDistro },
            () => runtimeState,
            60000,
          );
        },
        onRuntimeStateChange: (listener) => {
          runtimeListeners.add(listener);
          if (runtimeSynced) {
            try {
              listener(runtimeState);
            } catch {}
          } else {
            postToHost({ kind: "runtime.sync" });
          }
          return () => {
            runtimeListeners.delete(listener);
          };
        },
      }),
      configurable: false,
      enumerable: false,
      writable: false,
    });
    ${linkStatusBarGuard}
  })();`;
};
