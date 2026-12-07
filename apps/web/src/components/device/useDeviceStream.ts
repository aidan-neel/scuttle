import type { DevicePlatform } from "@scuttle/contracts";
import { useEffect, useState, useSyncExternalStore } from "react";
import { deviceServerBase } from "@/lib/device/deviceApi.ts";
import {
  createDeviceStreamClient,
  type DeviceStreamClient,
  IDLE_STREAM,
} from "@/lib/device/deviceStreamClient.ts";

const noSubscribe = () => () => undefined;
const idle = () => IDLE_STREAM;

export interface StreamDevice {
  readonly hostId: string;
  readonly deviceId: string;
  readonly platform: DevicePlatform;
}

/** A live stream for a booted device; paused while the page is hidden, closed on unmount. */
export function useDeviceStream(device: StreamDevice | null) {
  const [base, setBase] = useState<string | null>(null);
  const [client, setClient] = useState<DeviceStreamClient | null>(null);
  const hostId = device?.hostId ?? null;
  const deviceId = device?.deviceId ?? null;
  const platform = device?.platform ?? null;

  useEffect(() => {
    let active = true;
    void deviceServerBase().then((resolved) => {
      if (active) setBase(resolved);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (base === null || hostId === null || deviceId === null || platform === null) return;
    const created = createDeviceStreamClient({ base, hostId, deviceId, platform });
    const sync = () => {
      if (document.visibilityState === "hidden") created.stop();
      else created.start();
    };
    setClient(created);
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      created.stop();
      setClient(null);
    };
  }, [base, hostId, deviceId, platform]);

  const state = useSyncExternalStore(client?.subscribe ?? noSubscribe, client?.getState ?? idle);
  const target =
    base === null || hostId === null || deviceId === null || platform === null
      ? null
      : { base, hostId, deviceId, platform };

  return { client, state, target };
}
