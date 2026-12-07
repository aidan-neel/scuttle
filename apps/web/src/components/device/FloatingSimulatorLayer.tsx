import { useDeviceState } from "@/lib/device/deviceState.ts";
import { FloatingSimulatorWindow } from "./FloatingSimulatorWindow.tsx";
import { useSimulatorDock } from "./simulatorDock.ts";
import { refOf, useDeviceOps } from "./useDeviceOps.ts";

/** Renders the popped-out simulator while one floats; mount it only while `dock.floating`. */
export function FloatingSimulatorLayer() {
  const dock = useSimulatorDock();
  const load = useDeviceState();
  const ops = useDeviceOps();
  if (load.kind !== "ready" || dock.selected === null) return null;
  const chosen = dock.selected;
  const device = load.state.devices.find(
    (d) => d.hostId === chosen.hostId && d.id === chosen.deviceId && d.booted,
  );
  if (device === undefined) return null;

  return (
    <FloatingSimulatorWindow
      key={`${device.hostId}:${device.id}`}
      device={device}
      onDock={dock.dock}
      onPowerOff={() => {
        void ops.shutdown(device).then(() => dock.select(refOf(device)));
        dock.dock();
      }}
    />
  );
}
