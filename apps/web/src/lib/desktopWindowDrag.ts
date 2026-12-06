import type { DesktopBridge } from "@scuttle/contracts";

const DRAG_REGION = ".desktop-drag";

const inDragRegion = (target: EventTarget | null) =>
  target instanceof Element && target.closest(DRAG_REGION) !== null;

// Electrobun starts a native window move on any mousedown in a drag region and ends it only on a
// primary mouseup, so a middle or right press there would leave the window following the pointer.
export const installWindowDragGuard = (
  bridge: Pick<DesktopBridge, "endWindowMove">,
  doc: Document = document,
): (() => void) => {
  const view = doc.defaultView;
  const keepOffDragRegion = (event: MouseEvent) => {
    if (event.button !== 0 && inDragRegion(event.target)) event.stopPropagation();
  };
  const endMove = () => {
    void bridge.endWindowMove?.();
  };

  doc.body.addEventListener("mousedown", keepOffDragRegion);
  view?.addEventListener("mouseup", endMove, true);
  view?.addEventListener("blur", endMove);

  return () => {
    doc.body.removeEventListener("mousedown", keepOffDragRegion);
    view?.removeEventListener("mouseup", endMove, true);
    view?.removeEventListener("blur", endMove);
  };
};
