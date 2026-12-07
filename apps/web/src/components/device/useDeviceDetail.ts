import type { DeviceActionInput, DeviceDetail, DeviceRef } from "@scuttle/contracts";
import { useEffect, useRef, useState } from "react";
import { deviceApi } from "@/lib/device/deviceApi.ts";

export type ActionFeedback =
  | { readonly kind: "idle" }
  | { readonly kind: "pending"; readonly action: DeviceActionInput["type"] }
  | { readonly kind: "done"; readonly message: string }
  | { readonly kind: "failed"; readonly message: string };

const describe = (cause: unknown, fallback: string) =>
  cause instanceof Error && cause.message.length > 0 ? cause.message : fallback;

export interface DeviceActions {
  readonly detail: DeviceDetail | null;
  readonly feedback: ActionFeedback;
  readonly busy: boolean;
  readonly act: (input: DeviceActionInput, done: string) => Promise<boolean>;
  readonly refresh: () => void;
}

export function useDeviceDetail(device: DeviceRef | null): DeviceActions {
  const [detail, setDetail] = useState<DeviceDetail | null>(null);
  const [feedback, setFeedback] = useState<ActionFeedback>({ kind: "idle" });
  const [revision, setRevision] = useState(0);
  const busy = useRef(false);
  const hostId = device?.hostId ?? null;
  const deviceId = device?.deviceId ?? null;

  useEffect(() => {
    if (hostId === null || deviceId === null) {
      setDetail(null);
      return;
    }
    let active = true;
    void deviceApi
      .getDetail({ hostId, deviceId })
      .then((next) => {
        if (active) setDetail(next);
      })
      .catch((cause: unknown) => {
        if (active)
          setFeedback({ kind: "failed", message: describe(cause, "Could not read the device.") });
      });
    return () => {
      active = false;
    };
  }, [hostId, deviceId, revision]);

  const act = async (input: DeviceActionInput, done: string) => {
    if (device === null || busy.current) return false;
    busy.current = true;
    setFeedback({ kind: "pending", action: input.type });
    try {
      await deviceApi.runAction(device, input);
      setFeedback({ kind: "done", message: done });
      setRevision((value) => value + 1);
      return true;
    } catch (cause) {
      setFeedback({ kind: "failed", message: describe(cause, "The device action failed.") });
      return false;
    } finally {
      busy.current = false;
    }
  };

  return {
    detail,
    feedback,
    busy: feedback.kind === "pending",
    act,
    refresh: () => setRevision((value) => value + 1),
  };
}
