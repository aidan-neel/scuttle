import type { DevicePlatform } from "@scuttle/contracts";
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import type { DeviceHubTarget } from "@/lib/device/deviceApi.ts";
import { type AxElement, fetchAxElements } from "@/lib/device/deviceAx.ts";
import {
  clampPointer,
  displayAspect,
  displayRotation,
  normalizePointer,
} from "@/lib/device/deviceInput.ts";
import type { DeviceStreamClient, DeviceStreamState } from "@/lib/device/deviceStreamClient.ts";
import { cn } from "@/lib/utils";
import { axElementAt, cornerRadius, fitAspect, type Size, surfaceStyle } from "./viewportLayout.ts";

const PHONE_ASPECT = 9 / 19.5;
const BEZEL = 10;
const AX_REFRESH_MS = 2_500;

const PASS_THROUGH_KEYS = new Set(["Tab"]);

interface SimulatorViewportProps {
  readonly name: string;
  readonly platform: DevicePlatform;
  readonly client: DeviceStreamClient | null;
  readonly state: DeviceStreamState;
  readonly target: DeviceHubTarget | null;
  readonly showAx: boolean;
}

function useAxElements(target: DeviceHubTarget | null, enabled: boolean) {
  const [elements, setElements] = useState<ReadonlyArray<AxElement>>([]);
  const base = target?.base ?? null;
  const hostId = target?.hostId ?? null;
  const deviceId = target?.deviceId ?? null;
  const platform = target?.platform ?? null;

  useEffect(() => {
    if (!enabled || base === null || hostId === null || deviceId === null || platform === null) {
      setElements([]);
      return;
    }
    const current = { base, hostId, deviceId, platform };
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const load = async () => {
      try {
        setElements(await fetchAxElements(current, controller.signal));
      } catch {
        if (controller.signal.aborted) return;
        setElements([]);
      }
      if (!controller.signal.aborted) timer = setTimeout(() => void load(), AX_REFRESH_MS);
    };
    void load();
    return () => {
      controller.abort();
      if (timer !== null) clearTimeout(timer);
    };
  }, [enabled, base, hostId, deviceId, platform]);

  return elements;
}

function StatusVeil({
  state,
  onRetry,
}: {
  readonly state: DeviceStreamState;
  readonly onRetry: () => void;
}) {
  if (state.status === "streaming") return null;
  const failed = state.status === "error";
  const label =
    state.status === "reconnecting" ? "Reconnecting" : failed ? "Stream stopped" : "Connecting";

  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/70 px-5 text-center text-white/90">
      {!failed && <DotSpinner variant="working" label={label} />}
      <p className="text-label font-medium">{label}</p>
      {state.detail !== null && <p className="text-meta text-white/65">{state.detail}</p>}
      {failed && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          Reconnect
        </Button>
      )}
    </div>
  );
}

export function SimulatorViewport({
  name,
  platform,
  client,
  state,
  target,
  showAx,
}: SimulatorViewportProps) {
  const [bounds, setBounds] = useState<Size>({ width: 0, height: 0 });
  const [hovered, setHovered] = useState<AxElement | null>(null);
  const pressed = useRef(false);
  const screenRef = useRef<HTMLDivElement | null>(null);
  const axElements = useAxElements(target, showAx && state.status === "streaming");
  const rotation = displayRotation(state.screen);
  const aspect = displayAspect(state.screen, PHONE_ASPECT);
  const inner = fitAspect(
    { width: bounds.width - BEZEL * 2 - 24, height: bounds.height - BEZEL * 2 - 24 },
    aspect,
  );
  const frame = { width: inner.width + BEZEL * 2, height: inner.height + BEZEL * 2 };
  const surface = state.surface;

  const measure = (node: HTMLDivElement | null) => {
    if (node === null) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry === undefined) return;
      const { width, height } = entry.contentRect;
      setBounds((current) =>
        current.width === width && current.height === height ? current : { width, height },
      );
    });
    observer.observe(node);
    return () => observer.disconnect();
  };
  const mountSurface = (node: HTMLDivElement | null) => {
    if (node === null || surface === null) return;
    node.replaceChildren(surface);
    return () => node.replaceChildren();
  };

  const rect = () => screenRef.current?.getBoundingClientRect() ?? null;
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const box = rect();
    const point = box === null ? null : normalizePointer(event.clientX, event.clientY, box);
    if (point === null || event.button !== 0) return;
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    pressed.current = true;
    client?.touch("begin", point);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const box = rect();
    if (box === null) return;
    if (showAx) {
      const point = normalizePointer(event.clientX, event.clientY, box);
      setHovered(point === null ? null : axElementAt(axElements, point));
    }
    if (pressed.current) client?.touch("move", clampPointer(event.clientX, event.clientY, box));
  };
  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    const box = rect();
    if (!pressed.current || box === null) return;
    pressed.current = false;
    client?.touch("end", clampPointer(event.clientX, event.clientY, box));
  };
  const onKey = (phase: "down" | "up") => (event: KeyboardEvent<HTMLDivElement>) => {
    if (PASS_THROUGH_KEYS.has(event.key) || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    if (phase === "down" && event.repeat && event.key.length === 1) return;
    client?.key(phase, event.code, event.key);
  };

  return (
    <div
      ref={measure}
      className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center self-stretch"
    >
      <div
        className="relative shrink-0 bg-[#0c0c0d] shadow-[0_0_0_1px_rgb(255_255_255/9%),0_0_0_2px_rgb(0_0_0/55%),0_24px_48px_-24px_rgb(0_0_0/60%)]"
        style={{
          width: frame.width,
          height: frame.height,
          padding: BEZEL,
          borderRadius: cornerRadius(frame),
        }}
      >
        <div
          ref={screenRef}
          role="application"
          tabIndex={0}
          aria-label={`${name} screen. Click to tap, drag to swipe, and type to send keys.`}
          data-simulator-screen=""
          data-stream-status={state.status}
          data-transport={state.transport ?? undefined}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onPointerLeave={() => setHovered(null)}
          onWheel={(event) => {
            const box = rect();
            const point = box === null ? null : normalizePointer(event.clientX, event.clientY, box);
            if (point !== null && box !== null)
              client?.wheel(point, event.deltaX, event.deltaY, box);
          }}
          onKeyDown={onKey("down")}
          onKeyUp={onKey("up")}
          onPaste={(event) => {
            event.preventDefault();
            client?.text(event.clipboardData.getData("text/plain"));
          }}
          className="relative size-full cursor-default touch-none overflow-hidden bg-black outline-none select-none focus-visible:shadow-[0_0_0_2px_var(--color-primary)]"
          style={{ borderRadius: Math.max(0, cornerRadius(frame) - BEZEL) }}
        >
          <div
            ref={mountSurface}
            className="pointer-events-none absolute"
            style={surfaceStyle(inner, rotation)}
          />
          {showAx && (
            <div aria-hidden className="pointer-events-none absolute inset-0">
              {axElements.map((element) => (
                <span
                  key={element.id}
                  data-ax-element=""
                  className={cn(
                    "absolute rounded-[3px] border",
                    hovered?.id === element.id
                      ? "border-primary bg-primary/15"
                      : "border-sky-400/55 bg-sky-400/5",
                  )}
                  style={{
                    left: `${element.x * 100}%`,
                    top: `${element.y * 100}%`,
                    width: `${element.width * 100}%`,
                    height: `${element.height * 100}%`,
                  }}
                />
              ))}
            </div>
          )}
          {showAx && hovered !== null && hovered.label !== "" && (
            <span className="pointer-events-none absolute inset-x-2 bottom-2 truncate rounded-chip bg-black/80 px-2 py-1 text-center text-meta text-white">
              {hovered.role === "" ? hovered.label : `${hovered.role} · ${hovered.label}`}
            </span>
          )}
          <StatusVeil
            state={state}
            onRetry={() => {
              client?.stop();
              client?.start();
            }}
          />
        </div>
      </div>
      {platform === "ios" && state.status === "streaming" && !state.inputConnected && (
        <p className="absolute bottom-1 text-meta text-fg-muted">Waiting for touch input…</p>
      )}
    </div>
  );
}
