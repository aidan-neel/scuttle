import { useEffect } from "react";
import type { ImageZoom } from "./useImageZoom.ts";

export function useLightboxKeys({
  open,
  multiple,
  step,
  zoom,
}: {
  readonly open: boolean;
  readonly multiple: boolean;
  readonly step: (delta: number) => void;
  readonly zoom: ImageZoom;
}) {
  const { zoomIn, zoomOut, fit } = zoom;

  useEffect(() => {
    if (!open) return;
    const actions: Readonly<Record<string, () => void>> = {
      ...(multiple && { ArrowLeft: () => step(-1), ArrowRight: () => step(1) }),
      "+": zoomIn,
      "=": zoomIn,
      "-": zoomOut,
      "0": fit,
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const action = actions[event.key];
      if (action === undefined) return;
      event.preventDefault();
      action();
    };
    // Base UI dialogs stop arrow keys from bubbling past the popup.
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [open, multiple, step, zoomIn, zoomOut, fit]);
}
