import type { DeviceRef, DeviceSession, DeviceSummary } from "@scuttle/contracts";
import { useState } from "react";
import { deviceApi } from "@/lib/device/deviceApi.ts";

export type DeviceOp = "list" | "boot" | "shutdown";

const describe = (cause: unknown, fallback: string) =>
  cause instanceof Error && cause.message.length > 0 ? cause.message : fallback;

export const refOf = (device: DeviceSummary): DeviceRef => ({
  hostId: device.hostId,
  deviceId: device.id,
});

export function useDeviceOps() {
  const [pending, setPending] = useState<DeviceOp | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async <A>(op: DeviceOp, task: () => Promise<A>, fallback: string) => {
    setPending(op);
    setError(null);
    try {
      return await task();
    } catch (cause) {
      setError(describe(cause, fallback));
      return null;
    } finally {
      setPending(null);
    }
  };

  return {
    pending,
    error,
    list: () => run("list", deviceApi.listDevices, "Could not list devices."),
    boot: (device: DeviceSummary): Promise<DeviceSession | null> =>
      run("boot", () => deviceApi.openDevice(refOf(device)), `Could not boot ${device.name}.`),
    shutdown: (device: DeviceSummary) =>
      run(
        "shutdown",
        () => deviceApi.shutdownDevice(refOf(device)),
        `Could not shut down ${device.name}.`,
      ),
  };
}
