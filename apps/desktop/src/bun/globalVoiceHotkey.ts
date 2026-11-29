import type { DesktopVoiceHotkeyEvent, DesktopVoiceShortcutResult } from "@scuttle/contracts";

export interface NativeGlobalShortcutApi {
  readonly register: (accelerator: string, callback: () => void) => boolean;
  readonly unregister: (accelerator: string) => boolean;
  readonly isRegistered: (accelerator: string) => boolean;
}

const loadDefaultGlobalShortcut = (): NativeGlobalShortcutApi => {
  const mod = require("electrobun/bun") as { readonly GlobalShortcut: NativeGlobalShortcutApi };
  return mod.GlobalShortcut;
};

export interface GlobalVoiceHotkeyDeps {
  readonly globalShortcut?: NativeGlobalShortcutApi;
  readonly isWindowFocused?: () => boolean;
  readonly onTrigger: (event: DesktopVoiceHotkeyEvent) => void;
}

export interface GlobalVoiceHotkeyController {
  readonly setShortcut: (input: {
    readonly enabled: boolean;
    readonly accelerator: string | null;
  }) => DesktopVoiceShortcutResult;
  readonly getActiveAccelerator: () => string | null;
  readonly dispose: () => void;
}

export const createGlobalVoiceHotkeyController = (
  deps: GlobalVoiceHotkeyDeps,
): GlobalVoiceHotkeyController => {
  const shortcutApi = deps.globalShortcut ?? loadDefaultGlobalShortcut();
  let activeAccelerator: string | null = null;
  let disposed = false;

  const unregisterActive = (): void => {
    if (activeAccelerator === null) {
      return;
    }
    const previous = activeAccelerator;
    activeAccelerator = null;
    try {
      shortcutApi.unregister(previous);
    } catch {
      // Ignore native teardown failures.
    }
  };

  const handleTrigger = (): void => {
    if (disposed) {
      return;
    }
    let focused = false;
    if (deps.isWindowFocused) {
      try {
        focused = Boolean(deps.isWindowFocused());
      } catch {
        focused = false;
      }
    }
    try {
      deps.onTrigger({ kind: "trigger", focused });
    } catch {
      // Never throw out of a native shortcut callback.
    }
  };

  return {
    setShortcut: (input) => {
      if (disposed) {
        return { registered: false, accelerator: null };
      }

      const normalized = typeof input.accelerator === "string" ? input.accelerator.trim() : "";
      if (!input.enabled || normalized.length === 0) {
        unregisterActive();
        return { registered: false, accelerator: null };
      }

      if (activeAccelerator === normalized) {
        try {
          if (shortcutApi.isRegistered(normalized)) {
            return { registered: true, accelerator: normalized };
          }
        } catch {
          // Fall through to re-register.
        }
        activeAccelerator = null;
      } else if (activeAccelerator !== null) {
        unregisterActive();
      }

      try {
        const registered = Boolean(shortcutApi.register(normalized, handleTrigger));
        if (registered) {
          activeAccelerator = normalized;
          return { registered: true, accelerator: normalized };
        }
      } catch {
        // Registration failed on this platform/accelerator.
      }
      return { registered: false, accelerator: normalized };
    },
    getActiveAccelerator: () => activeAccelerator,
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      unregisterActive();
    },
  };
};
