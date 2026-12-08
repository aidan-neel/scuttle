// Injected into the main webview on every page load. Before injection the shell replaces the
// boot placeholder on the last line with `{ platform, appVersion, serverUrl }`.
(function installScuttleDesktop(window, boot) {
  "use strict";

  const tauri = window.__TAURI__;
  if (window.scuttleDesktop || !tauri || !tauri.core || !tauri.event) return;

  const EVENTS = {
    windowState: "scuttle://window-state",
    updateState: "scuttle://update-state",
    runtimeState: "scuttle://runtime-state",
    voiceHotkey: "scuttle://voice-hotkey",
    navigate: "scuttle://navigate",
    beforeQuit: "scuttle://before-quit",
  };
  const DRAG_EXCLUDED =
    '.desktop-no-drag, button, a, input, select, textarea, [role="button"], [role="tab"]';
  const ERROR_WINDOW_MS = 60000;
  const MAX_ERRORS_PER_WINDOW = 20;
  const MAX_FIELD_CHARS = 8000;

  const invoke = (command, args) => tauri.core.invoke(command, args);
  const ignore = () => undefined;
  const fireAndForget = (command, args) => invoke(command, args).then(ignore, ignore);
  const listen = (eventName, handler) => tauri.event.listen(eventName, handler).catch(ignore);

  const location = window.location;
  const servedOverHttp =
    /^https?:$/i.test(location.protocol) && location.hostname !== "tauri.localhost";
  const withServerUrl = (raw) =>
    Object.freeze({ ...raw, serverUrl: servedOverHttp ? location.origin : raw.serverUrl });
  const info = withServerUrl(boot);

  const safely = (listener, value) => {
    try {
      listener(value);
    } catch {
      // A throwing listener must not stop delivery to the others.
    }
  };

  const createSignal = (eventName) => {
    const listeners = new Set();
    listen(eventName, (event) => {
      for (const listener of listeners) safely(listener, event.payload);
    });

    return (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    };
  };

  const createState = (eventName, command) => {
    const listeners = new Set();
    let current;
    let currentJson = null;
    const deliver = (value) => {
      const json = JSON.stringify(value);
      if (json === currentJson) return;
      current = value;
      currentJson = json;
      for (const listener of listeners) safely(listener, value);
    };
    listen(eventName, (event) => deliver(event.payload));

    return {
      get: () =>
        invoke(command).then((value) => {
          deliver(value);
          return value;
        }),
      subscribe: (listener) => {
        listeners.add(listener);
        if (currentJson !== null) safely(listener, current);
        else invoke(command).then(deliver, ignore);
        return () => {
          listeners.delete(listener);
        };
      },
    };
  };

  const windowState = createState(EVENTS.windowState, "get_window_state");
  const updateState = createState(EVENTS.updateState, "get_update_state");
  const runtimeState = createState(EVENTS.runtimeState, "get_runtime_state");
  const onVoiceHotkey = createSignal(EVENTS.voiceHotkey);
  const onBeforeQuit = createSignal(EVENTS.beforeQuit);
  const navigateListeners = new Set();
  const emitNavigate = (href) => {
    for (const listener of navigateListeners) safely(listener, href);
  };
  listen(EVENTS.navigate, (event) => emitNavigate(event.payload));

  let errorWindowStart = 0;
  let errorCount = 0;
  const clip = (value) => String(value).slice(0, MAX_FIELD_CHARS);
  const reportRendererError = (source, error, fallbackMessage) => {
    const now = Date.now();
    if (now - errorWindowStart > ERROR_WINDOW_MS) {
      errorWindowStart = now;
      errorCount = 0;
    }
    if (errorCount >= MAX_ERRORS_PER_WINDOW) return;

    errorCount += 1;
    const hasMessage = error && typeof error === "object" && "message" in error;
    const message = hasMessage ? error.message : (error ?? fallbackMessage);
    const stack = error && typeof error.stack === "string" ? clip(error.stack) : null;
    const report = {
      source,
      message: clip(message ?? "Unknown error"),
      stack,
      url: clip(location.origin + location.pathname).slice(0, 2048),
    };
    fireAndForget("report_renderer_error", { report });
  };
  window.addEventListener("error", (event) =>
    reportRendererError("error", event.error, event.message),
  );
  window.addEventListener("unhandledrejection", (event) =>
    reportRendererError("unhandledrejection", event.reason, "Unhandled promise rejection"),
  );

  window.addEventListener("mousedown", (event) => {
    if (event.button !== 0 || event.detail !== 1) return;

    const target = event.target instanceof window.Element ? event.target : null;
    if (!target || !target.closest(".desktop-drag") || target.closest(DRAG_EXCLUDED)) return;

    fireAndForget("start_window_drag");
  });

  const openExternal = (url) => invoke("open_external", { url }).then(ignore);

  Object.defineProperty(window, "scuttleDesktop", {
    value: Object.freeze({
      info,
      getDesktopInfo: () => invoke("get_desktop_info").then(withServerUrl, () => info),
      openExternal,
      saveFile: (input) =>
        invoke("save_file", {
          input: {
            fileName: input && typeof input.fileName === "string" ? input.fileName : "",
            base64: input && typeof input.base64 === "string" ? input.base64 : "",
          },
        }),
      minimizeWindow: () => fireAndForget("minimize_window"),
      toggleMaximizeWindow: () => fireAndForget("toggle_maximize_window"),
      endWindowMove: () => Promise.resolve(),
      closeWindow: () => fireAndForget("close_window"),
      getWindowState: windowState.get,
      onWindowStateChange: windowState.subscribe,
      onNavigate: (listener) => {
        navigateListeners.add(listener);
        return () => {
          navigateListeners.delete(listener);
        };
      },
      onBeforeQuit,
      getUpdateState: updateState.get,
      checkForDesktopUpdate: () => invoke("check_for_update"),
      downloadDesktopUpdate: () => invoke("download_update"),
      applyDesktopUpdate: () => invoke("apply_update").then(ignore),
      setUpdateTrack: (track) =>
        invoke("set_update_track", { track: track === "beta" ? "beta" : "stable" }),
      onUpdateStateChange: updateState.subscribe,
      setVoiceGlobalShortcut: (input) =>
        invoke("set_voice_global_shortcut", {
          input: {
            enabled: Boolean(input && input.enabled),
            accelerator: input && typeof input.accelerator === "string" ? input.accelerator : null,
          },
        }).catch(() => ({ registered: false, accelerator: null })),
      onVoiceHotkey,
      setVoiceHudState: (state) => fireAndForget("set_voice_hud_state", { state }),
      getRuntimeState: runtimeState.get,
      setRuntimePreference: (input) =>
        invoke("set_runtime_preference", {
          input: {
            mode: input && input.mode === "wsl" ? "wsl" : "local",
            wslDistro: input && typeof input.wslDistro === "string" ? input.wslDistro : null,
          },
        }),
      onRuntimeStateChange: runtimeState.subscribe,
    }),
    configurable: false,
    enumerable: false,
    writable: false,
  });

  if (boot.platform === "win32") hideLinkStatusBar(window, openExternal, emitNavigate);

  // WebView2 previews the href of any hovered or focused anchor in a status bar. Moving the href
  // to a data attribute hides it; clicks, middle clicks, and Enter still follow the link.
  function hideLinkStatusBar(page, openLink, navigate) {
    const doc = page.document;
    const stored = "data-scuttle-href";
    const hiddenLink = `a[${stored}]`;

    const hide = (anchor) => {
      const href = anchor.getAttribute("href");
      if (href === null || anchor.hasAttribute("download")) return;

      anchor.setAttribute(stored, href);
      anchor.removeAttribute("href");
      if (!anchor.hasAttribute("tabindex")) anchor.setAttribute("tabindex", "0");
      if (!anchor.hasAttribute("role")) anchor.setAttribute("role", "link");
    };
    const hideWithin = (node) => {
      if (!(node instanceof page.Element)) return;

      if (node.localName === "a") hide(node);
      for (const anchor of node.querySelectorAll("a[href]")) hide(anchor);
    };

    new page.MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "childList") {
          for (const node of record.addedNodes) hideWithin(node);
        } else if (record.target instanceof page.Element && record.target.localName === "a") {
          hide(record.target);
        }
      }
    }).observe(doc, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["href"],
    });
    for (const anchor of doc.querySelectorAll("a[href]")) hide(anchor);

    // The cursor sits in Tailwind's base layer so `cursor-*` utilities still win over it.
    const addCursorStyle = () => {
      const style = doc.createElement("style");
      style.textContent = `@layer theme, base, components, utilities;
@layer base { ${hiddenLink}:not([aria-disabled="true"]) { cursor: pointer; } }`;
      (doc.head ?? doc.documentElement).append(style);
    };
    if (doc.documentElement) addCursorStyle();
    else doc.addEventListener("DOMContentLoaded", addCursorStyle, { once: true });

    // Bubbling on `window` runs after React's handlers, so a router link has already claimed it.
    const follow = (event) => {
      if (event.defaultPrevented || event.button > 1) return;

      const target = event.target instanceof page.Element ? event.target : null;
      const anchor = target && target.closest(hiddenLink);
      if (!anchor || anchor.getAttribute("aria-disabled") === "true") return;

      const url = URL.parse(anchor.getAttribute(stored) ?? "", doc.baseURI);
      if (url === null) return;

      const inApp = url.protocol === page.location.protocol && url.host === page.location.host;
      if (!inApp && !["http:", "https:", "mailto:"].includes(url.protocol)) return;

      event.preventDefault();
      if (!inApp) {
        openLink(url.href);
        return;
      }

      const newWindow = event.button === 1 || event.ctrlKey || event.metaKey || event.shiftKey;
      if (newWindow) navigate(`${url.pathname}${url.search}${url.hash}`);
      else page.location.assign(url.href);
    };
    page.addEventListener("click", follow);
    page.addEventListener("auxclick", follow);
    page.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.defaultPrevented || event.isComposing) return;

      const { target, ctrlKey, metaKey, shiftKey, altKey } = event;
      if (!(target instanceof page.Element) || !target.matches(hiddenLink)) return;

      event.preventDefault();
      const init = { bubbles: true, cancelable: true, ctrlKey, metaKey, shiftKey, altKey };
      target.dispatchEvent(new page.MouseEvent("click", init));
    });
  }
})(window, __SCUTTLE_BOOT__);
