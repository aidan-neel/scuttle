import type { DesktopRuntimeState } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";

export function useDesktopRuntimeState(): DesktopRuntimeState | null {
  const [state, setState] = useState<DesktopRuntimeState | null>(null);

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (bridge === null) return;

    let active = true;
    const unsubscribe = bridge.onRuntimeStateChange?.((next) => {
      if (active) setState(next);
    });
    void bridge.getRuntimeState?.().then((next) => {
      if (active) setState(next);
    });

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  return state;
}
