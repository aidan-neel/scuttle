import type { DeviceSummary } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { deviceApi } from "@/lib/device/deviceApi.ts";
import { saveBlob } from "@/lib/saveBlob.ts";
import { cn } from "@/lib/utils";
import { SimulatorToolbar } from "./SimulatorToolbar.tsx";
import { SimulatorToolsDrawer } from "./SimulatorToolsDrawer.tsx";
import { SimulatorViewport } from "./SimulatorViewport.tsx";
import { useDeviceDetail } from "./useDeviceDetail.ts";
import { useDeviceStream } from "./useDeviceStream.ts";

interface LiveSimulatorProps {
  readonly device: DeviceSummary;
  readonly mode: "docked" | "floating";
  readonly onFloatOrDock: () => void;
  readonly onPowerOff: () => void;
}

const NOTICE_MS = 4_000;

const copyImage = async (blob: Blob) => {
  if (typeof ClipboardItem === "undefined" || navigator.clipboard?.write === undefined)
    return false;
  try {
    await navigator.clipboard.write([new ClipboardItem({ [blob.type || "image/png"]: blob })]);
    return true;
  } catch {
    return false;
  }
};

export function LiveSimulator({ device, mode, onFloatOrDock, onPowerOff }: LiveSimulatorProps) {
  const ref = { hostId: device.hostId, deviceId: device.id };
  const { client, state, target } = useDeviceStream({ ...ref, platform: device.platform });
  const actions = useDeviceDetail(ref);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [showAx, setShowAx] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const live = state.status === "streaming";

  useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const screenshot = async () => {
    setCapturing(true);
    try {
      const blob = await deviceApi.screenshot(ref);
      const copied = await copyImage(blob);
      const stamp = new Date().toISOString().slice(0, 19).replaceAll(":", "-");
      const saved = await saveBlob(blob, `${device.name} ${stamp}.png`);
      const where = saved.kind === "saved" ? `Saved to ${saved.path}` : "Saved";
      setNotice(copied ? `${where} and copied.` : `${where}.`);
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : "The screenshot failed.");
    } finally {
      setCapturing(false);
    }
  };

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1">
      <div className="relative flex min-h-0 min-w-0 flex-1 items-center gap-3 px-3 py-3">
        <SimulatorViewport
          name={device.name}
          platform={device.platform}
          client={client}
          state={state}
          target={target}
          showAx={showAx}
        />
        <SimulatorToolbar
          mode={mode}
          live={live}
          toolsOpen={toolsOpen}
          capturing={capturing}
          onHome={() => client?.button("home")}
          onLock={() => client?.button("lock")}
          onRotate={() => client?.rotate()}
          onScreenshot={() => void screenshot()}
          onToggleTools={() => setToolsOpen((open) => !open)}
          onFloatOrDock={onFloatOrDock}
          onPowerOff={onPowerOff}
        />
        {notice !== null && (
          <p
            role="status"
            className="absolute bottom-3 left-1/2 max-w-[80%] -translate-x-1/2 truncate rounded-full bg-menu px-3 py-1 text-meta text-fg-secondary shadow-menu"
          >
            {notice}
          </p>
        )}
      </div>
      {toolsOpen && (
        <SimulatorToolsDrawer
          actions={actions}
          showAx={showAx}
          onShowAxChange={setShowAx}
          onClose={() => setToolsOpen(false)}
          className={cn(
            "w-68 shrink-0",
            mode === "floating" && "absolute inset-y-0 right-0 z-10 shadow-menu",
          )}
        />
      )}
    </div>
  );
}
