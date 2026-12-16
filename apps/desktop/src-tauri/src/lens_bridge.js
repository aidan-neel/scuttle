(function installScuttleLens(window) {
  "use strict";

  const tauri = window.__TAURI__;
  if (window.scuttleLens || !tauri?.core || !tauri.event) return;

  const invoke = (command, args) => tauri.core.invoke(command, args);
  const ignore = () => undefined;
  const fireAndForget = (command, args) => invoke(command, args).then(ignore, ignore);
  const createSignal = (eventName) => {
    const listeners = new Set();
    tauri.event.listen(eventName, ({ payload }) => {
      for (const listener of listeners) listener(payload);
    });

    return (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
  };

  Object.defineProperty(window, "scuttleLens", {
    value: Object.freeze({
      getSession: () => invoke("get_lens_session"),
      onSession: createSignal("scuttle://lens-session"),
      ready: (sessionId) => fireAndForget("reveal_lens_overlay", { sessionId }),
      submit: (payload) => invoke("submit_lens_capture", { payload }).then(ignore),
      cancel: () => fireAndForget("cancel_lens_capture"),
    }),
  });
})(window);
