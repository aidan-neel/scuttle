import type { DeviceRef } from "@scuttle/contracts";
import { createContext, use, useState } from "react";

export interface SimulatorDock {
  readonly selected: DeviceRef | null;
  readonly floating: boolean;
  readonly select: (ref: DeviceRef | null) => void;
  readonly float: () => void;
  readonly dock: () => void;
}

export const SimulatorDockContext = createContext<SimulatorDock | null>(null);

export function useSimulatorDockState(onDock: () => void): SimulatorDock {
  const [selected, setSelected] = useState<DeviceRef | null>(null);
  const [floating, setFloating] = useState(false);

  return {
    selected,
    floating,
    select: (ref) => {
      setSelected(ref);
      if (ref === null) setFloating(false);
    },
    float: () => setFloating(true),
    dock: () => {
      setFloating(false);
      onDock();
    },
  };
}

export const useSimulatorDock = (): SimulatorDock => {
  const dock = use(SimulatorDockContext);
  if (dock === null) throw new Error("useSimulatorDock must be used inside a thread's panels.");
  return dock;
};

export const sameDevice = (a: DeviceRef | null, b: DeviceRef | null) =>
  a !== null && b !== null && a.hostId === b.hostId && a.deviceId === b.deviceId;
