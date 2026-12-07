import { describe, expect, test } from "bun:test";
import { DeviceSummary } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { groupByHost } from "../../src/components/device/DevicePicker.tsx";
import { clampWindow, FLOAT_MIN, sameRect } from "../../src/components/device/floatingWindow.ts";
import { pickDevice } from "../../src/components/device/SimulatorWorkspace.tsx";
import {
  axElementAt,
  fitAspect,
  surfaceStyle,
} from "../../src/components/device/viewportLayout.ts";
import { AvccDemuxer, avcCodecString } from "../../src/lib/device/avcc.ts";
import { flattenAndroidAx, flattenIosAx } from "../../src/lib/device/deviceAx.ts";

const decodeDevice = Schema.decodeUnknownSync(DeviceSummary);

interface DeviceFields {
  readonly id?: string;
  readonly hostId?: string;
  readonly hostLabel?: string;
  readonly name?: string;
  readonly booted?: boolean;
}

const device = (fields: DeviceFields): DeviceSummary =>
  decodeDevice({
    id: "A",
    hostId: "local",
    hostLabel: "This computer",
    platform: "ios",
    name: "iPhone 16 Pro",
    version: "iOS 18.4",
    booted: false,
    physical: false,
    ...fields,
  });

describe("viewport layout", () => {
  test("fits the device frame inside its bounds at the right aspect", () => {
    expect(fitAspect({ width: 400, height: 1000 }, 0.5)).toEqual({ width: 400, height: 800 });
    expect(fitAspect({ width: 1000, height: 400 }, 0.5)).toEqual({ width: 200, height: 400 });
    expect(fitAspect({ width: 0, height: 400 }, 0.5)).toEqual({ width: 0, height: 0 });
  });

  test("sizes a quarter-turned surface to the raw portrait frame and centres it", () => {
    expect(surfaceStyle({ width: 400, height: 200 }, 90)).toEqual({
      width: 200,
      height: 400,
      left: 100,
      top: -100,
      transform: "rotate(90deg)",
    });
    expect(surfaceStyle({ width: 200, height: 400 }, 0).transform).toBeUndefined();
  });

  test("picks the smallest accessibility element under the pointer", () => {
    const big = { id: "big", label: "Card", role: "Other", x: 0, y: 0, width: 1, height: 0.5 };
    const small = {
      id: "small",
      label: "Continue",
      role: "Button",
      x: 0.1,
      y: 0.1,
      width: 0.2,
      height: 0.1,
    };
    expect(axElementAt([big, small], { x: 0.15, y: 0.15 })?.id).toBe("small");
    expect(axElementAt([big, small], { x: 0.5, y: 0.4 })?.id).toBe("big");
    expect(axElementAt([big, small], { x: 0.5, y: 0.9 })).toBeNull();
  });

  test("keeps the floating window inside the thread and above its minimum size", () => {
    expect(
      clampWindow({ x: -50, y: 900, width: 100, height: 100 }, { width: 800, height: 700 }),
    ).toEqual({
      x: 12,
      y: 700 - FLOAT_MIN.height - 12,
      width: FLOAT_MIN.width,
      height: FLOAT_MIN.height,
    });
  });
});

describe("device choice", () => {
  test("groups devices by host with booted devices first", () => {
    const groups = groupByHost([
      device({ id: "B", name: "iPhone SE" }),
      device({ id: "C", hostId: "ssh-1", hostLabel: "MacBook Air" }),
      device({ id: "A", name: "iPhone 16 Pro", booted: true }),
    ]);
    expect(groups.map((g) => [g.label, g.devices.map((d) => String(d.id))])).toEqual([
      ["This computer", ["A", "B"]],
      ["MacBook Air", ["C"]],
    ]);
  });

  test("prefers the chosen device, then a booted one, then the first", () => {
    const list = [device({ id: "A" }), device({ id: "B", booted: true })];
    expect(String(pickDevice(list, { hostId: "local", deviceId: "A" })?.id)).toBe("A");
    expect(String(pickDevice(list, null)?.id)).toBe("B");
    expect(String(pickDevice([device({ id: "Z" })], { hostId: "x", deviceId: "y" })?.id)).toBe("Z");
    expect(pickDevice([], null)).toBeNull();
  });
});

describe("stream parsing", () => {
  test("demuxes AVCC chunks split across reads", () => {
    const demuxer = new AvccDemuxer();
    const chunk = new Uint8Array([0, 0, 0, 4, 1, 0x01, 0x64, 0x00, 0, 0, 0, 2, 3, 9]);
    expect(demuxer.push(chunk.subarray(0, 6))).toEqual([]);
    const chunks = demuxer.push(chunk.subarray(6));
    expect(chunks.map((c) => [c.type, [...c.payload]])).toEqual([
      ["description", [0x01, 0x64, 0x00]],
      ["delta", [9]],
    ]);
    expect(avcCodecString(new Uint8Array([1, 0x64, 0x00, 0x1f]))).toBe("avc1.64001f");
  });

  test("flattens serve-sim and serve-emu accessibility trees to screen fractions", () => {
    const ios = flattenIosAx([
      {
        frame: { x: 0, y: 0, width: 400, height: 800 },
        children: [
          { AXLabel: "Continue", type: "Button", frame: { x: 40, y: 700, width: 320, height: 50 } },
        ],
      },
    ]);
    expect(ios).toEqual([
      {
        id: "0.0",
        label: "Continue",
        role: "Button",
        x: 0.1,
        y: 0.875,
        width: 0.8,
        height: 0.0625,
      },
    ]);
    const android = flattenAndroidAx([
      { bounds: { left: 0, top: 0, right: 1000, bottom: 2000 } },
      {
        text: "OK",
        className: "android.widget.Button",
        bounds: { left: 100, top: 200, right: 300, bottom: 300 },
      },
      { bounds: { left: 0, top: 0, right: 10, bottom: 10 } },
    ]);
    expect(android).toEqual([
      { id: "0", label: "OK", role: "Button", x: 0.1, y: 0.1, width: 0.2, height: 0.05 },
    ]);
  });
});

describe("floating window", () => {
  test("treats a clamp that changes nothing as the same rect", () => {
    const rect = { x: 40, y: 40, width: 360, height: 640 };
    expect(sameRect(rect, clampWindow(rect, { width: 1200, height: 900 }))).toBe(true);
    expect(sameRect(rect, clampWindow(rect, { width: 300, height: 900 }))).toBe(false);
  });
});
