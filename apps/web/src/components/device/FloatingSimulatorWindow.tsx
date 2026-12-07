import { PanelRight as DockIcon, Mobile as MobileIcon } from "@mynaui/icons-react";
import type { DeviceSummary } from "@scuttle/contracts";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { clampWindow, initialWindow, sameRect, type WindowRect } from "./floatingWindow.ts";
import { versionLabel } from "./DevicePicker.tsx";
import { LiveSimulator } from "./LiveSimulator.tsx";

interface FloatingSimulatorWindowProps {
  readonly device: DeviceSummary;
  readonly onDock: () => void;
  readonly onPowerOff: () => void;
}

type Gesture = {
  readonly kind: "move" | "resize";
  readonly startX: number;
  readonly startY: number;
  readonly from: WindowRect;
};

export function FloatingSimulatorWindow({
  device,
  onDock,
  onPowerOff,
}: FloatingSimulatorWindowProps) {
  const [rect, setRect] = useState<WindowRect | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const windowRef = useRef<HTMLDivElement | null>(null);
  const container = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const parent = windowRef.current?.parentElement ?? null;
    container.current = parent;
    if (parent === null) return;
    const fit = () => {
      const bounds = { width: parent.clientWidth, height: parent.clientHeight };
      setRect((current) => {
        const next = current === null ? initialWindow(bounds) : clampWindow(current, bounds);
        return current !== null && sameRect(current, next) ? current : next;
      });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(parent);
    return () => observer.disconnect();
  }, []);

  const begin = (kind: Gesture["kind"]) => (event: PointerEvent<HTMLElement>) => {
    if (rect === null || event.button !== 0) return;
    if (
      kind === "move" &&
      event.target instanceof Element &&
      event.target.closest("button") !== null
    )
      return;
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = { kind, startX: event.clientX, startY: event.clientY, from: rect };
  };
  const track = (event: PointerEvent<HTMLElement>) => {
    const active = gesture.current;
    const parent = container.current;
    if (active === null || parent === null) return;
    const dx = event.clientX - active.startX;
    const dy = event.clientY - active.startY;
    const { from } = active;
    const next =
      active.kind === "move"
        ? { ...from, x: from.x + dx, y: from.y + dy }
        : { ...from, width: from.width + dx, height: from.height + dy };
    setRect(clampWindow(next, { width: parent.clientWidth, height: parent.clientHeight }));
  };
  const finish = (event: PointerEvent<HTMLElement>) => {
    track(event);
    gesture.current = null;
  };
  const cancel = () => {
    gesture.current = null;
  };

  return (
    <div
      ref={windowRef}
      role="dialog"
      aria-modal={false}
      aria-label={`${device.name} simulator`}
      data-floating-simulator=""
      className="absolute z-40 flex flex-col overflow-hidden rounded-dialog bg-canvas shadow-[0_0_0_1px_var(--color-edge-strong),0_24px_64px_-16px_rgb(0_0_0/55%)]"
      style={
        rect === null
          ? { visibility: "hidden" }
          : { left: rect.x, top: rect.y, width: rect.width, height: rect.height }
      }
    >
      <div
        className="flex h-9 shrink-0 cursor-grab items-center gap-2 border-b border-line bg-panel pr-1 pl-3 select-none active:cursor-grabbing"
        onPointerDown={begin("move")}
        onPointerMove={track}
        onPointerUp={finish}
        onPointerCancel={cancel}
      >
        <Icon icon={MobileIcon} className="size-3.5 text-fg-muted" />
        <span className="min-w-0 flex-1 truncate text-label font-medium text-fg">
          {device.name}
          <span className="ml-1.5 font-normal text-fg-muted">{versionLabel(device)}</span>
        </span>
        <Button variant="ghost" size="sm" onClick={onDock}>
          <Icon icon={DockIcon} />
          Dock to panel
        </Button>
      </div>
      <LiveSimulator
        device={device}
        mode="floating"
        onFloatOrDock={onDock}
        onPowerOff={onPowerOff}
      />
      <span
        aria-hidden
        className="absolute right-0 bottom-0 size-4 cursor-nwse-resize"
        onPointerDown={begin("resize")}
        onPointerMove={track}
        onPointerUp={finish}
        onPointerCancel={cancel}
      />
    </div>
  );
}
