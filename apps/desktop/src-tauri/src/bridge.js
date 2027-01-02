// Injected into the main webview on every page load. Before injection the shell replaces the
// boot placeholder on the last line with `{ platform, appVersion, flavor, serverUrl }`.
(function installScuttleDesktop(window, boot) {
  "use strict";

  const tauri = window.__TAURI__;
  if (window.scuttleDesktop || !tauri || !tauri.core || !tauri.event) return;

  const EVENTS = {
    windowState: "scuttle://window-state",
    updateState: "scuttle://update-state",
    serviceState: "scuttle://background-service-state",
    runtimeState: "scuttle://runtime-state",
    voiceHotkey: "scuttle://voice-hotkey",
    navigate: "scuttle://navigate",
    beforeQuit: "scuttle://before-quit",
    movedToBackground: "scuttle://moved-to-background",
  };
  const DRAG_EXCLUDED =
    '.desktop-no-drag, button, a, input, select, textarea, [role="button"], [role="tab"]';
  const NATIVE_MENU_TARGETS =
    'input, textarea, [contenteditable]:not([contenteditable="false"]), a[href], img';
  const ERROR_WINDOW_MS = 60000;
  const MAX_ERRORS_PER_WINDOW = 20;
  const MAX_FIELD_CHARS = 8000;
  const ZOOM_KEYS = new Map([
    ["=", "in"],
    ["+", "in"],
    ["-", "out"],
    ["_", "out"],
    ["0", "reset"],
  ]);
  const UPDATE_TRACKS = new Set(["stable", "beta", "nightly"]);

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
  const onServiceState = createSignal(EVENTS.serviceState);
  const onVoiceHotkey = createSignal(EVENTS.voiceHotkey);
  const onBeforeQuit = createSignal(EVENTS.beforeQuit);
  const onMovedToBackground = createSignal(EVENTS.movedToBackground);
  const onNavigate = createSignal(EVENTS.navigate);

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

  const isMac = boot.platform === "darwin";
  window.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.altKey) return;
    const modifier = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    const step = modifier ? ZOOM_KEYS.get(event.key) : undefined;
    if (!step) return;

    event.preventDefault();
    if (event.repeat) return;
    fireAndForget("set_zoom", { step });
  });

  // WebView2's browser menu (Back, Reload, Inspect) has no place on plain chrome, but text fields,
  // selections, links, and images keep it for paste, copy, and save. Scuttle's own context menus
  // still open, since this runs after them and never stops propagation.
  const keepsNativeMenu = (target, selectedText) =>
    selectedText.length > 0 || Boolean(target && target.closest(NATIVE_MENU_TARGETS));

  if (boot.platform === "win32") {
    window.addEventListener("contextmenu", (event) => {
      if (event.defaultPrevented) return;

      const target = event.target instanceof window.Element ? event.target : null;
      const selection = window.getSelection ? window.getSelection() : null;
      if (keepsNativeMenu(target, selection ? String(selection) : "")) return;

      event.preventDefault();
    });
  }

  Object.defineProperty(window, "scuttleDesktop", {
    value: Object.freeze({
      info,
      getDesktopInfo: () => invoke("get_desktop_info").then(withServerUrl, () => info),
      openExternal: (url) => invoke("open_external", { url }).then(ignore),
      openFolder: (path) =>
        invoke("open_folder", { path: typeof path === "string" ? path : "" }).then(ignore),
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
      onNavigate,
      onBeforeQuit,
      getUpdateState: updateState.get,
      checkForDesktopUpdate: () => invoke("check_for_update"),
      downloadDesktopUpdate: () => invoke("download_update"),
      applyDesktopUpdate: () => invoke("apply_update").then(ignore),
      setUpdateTrack: (track) =>
        invoke("set_update_track", { track: UPDATE_TRACKS.has(track) ? track : "stable" }),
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
      setLensGlobalShortcut: (input) =>
        invoke("set_lens_global_shortcut", {
          input: {
            enabled: Boolean(input?.enabled),
            accelerator: typeof input?.accelerator === "string" ? input.accelerator : null,
          },
        }).catch(() => ({ registered: false, accelerator: null })),
      setLensTarget: (target) =>
        fireAndForget("set_lens_target", {
          target: {
            threadId: typeof target?.threadId === "string" ? target.threadId : null,
            threadTitle: typeof target?.threadTitle === "string" ? target.threadTitle : null,
          },
        }),
      triggerLensCapture: () => invoke("trigger_lens_capture").then(ignore),
      onLensSubmit: createSignal("scuttle://lens-submit"),
      onLensError: createSignal("scuttle://lens-error"),
      getRuntimeState: runtimeState.get,
      restartBackend: () => invoke("restart_backend"),
      setRuntimePreference: (input) =>
        invoke("set_runtime_preference", {
          input: {
            mode: input && input.mode === "wsl" ? "wsl" : "local",
            wslDistro: input && typeof input.wslDistro === "string" ? input.wslDistro : null,
          },
        }),
      onRuntimeStateChange: runtimeState.subscribe,
      getBackgroundServiceState: () => invoke("get_background_service_state"),
      setBackgroundServiceEnabled: (enabled) =>
        invoke("set_background_service_enabled", { enabled: enabled === true }),
      onBackgroundServiceStateChange: onServiceState,
      getKeepRunningInBackground: () => invoke("get_keep_running_in_background"),
      setKeepRunningInBackground: (enabled) =>
        invoke("set_keep_running_in_background", { enabled: enabled === true }),
      onMovedToBackground,
    }),
    configurable: false,
    enumerable: false,
    writable: false,
  });
})(window, __SCUTTLE_BOOT__);
