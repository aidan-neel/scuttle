import { describe, expect, test } from "bun:test";
import {
  captureIdOf,
  choiceFor,
  describeFallback,
  fallbackFor,
  type MediaInput,
  microphoneName,
  NO_MICROPHONES,
  readInventory,
  selectMicrophone,
} from "@/speech/microphoneModel.ts";

const input = (deviceId: string, label: string, groupId = deviceId): MediaInput => ({
  kind: "audioinput",
  deviceId,
  label,
  groupId,
});

const YETI = input("yeti", "Yeti Nano", "g1");
const HEADSET = input("headset", "Headset", "g2");
const ALIAS = input("default", "Default - Yeti Nano", "g1");
const inventory = readInventory([ALIAS, YETI, HEADSET], "granted");
const YETI_CHOICE = { kind: "device", id: "yeti", label: "Yeti Nano" } as const;

const select = (
  choice: Parameters<typeof selectMicrophone>[0]["choice"],
  from = inventory,
  legacyId = "default",
) => selectMicrophone({ choice, legacyId, inventory: from });

describe("readInventory", () => {
  test("lists physical microphones without the system aliases and names the default by its group", () => {
    const communications = input("communications", "Communications - Headset", "g2");
    const read = readInventory([ALIAS, communications, YETI, HEADSET], "granted");

    expect(read.devices.map((device) => device.id)).toEqual(["yeti", "headset"]);
    expect(read.defaultLabel).toBe("Yeti Nano");
  });

  test("names the only microphone as the default when the browser has no alias", () => {
    expect(readInventory([HEADSET], "granted").defaultLabel).toBe("Headset");
  });

  test("leaves the default unnamed when several microphones have no alias", () => {
    expect(readInventory([YETI, HEADSET], "granted").defaultLabel).toBeNull();
  });

  test("hides devices but reports one connected while labels are withheld", () => {
    const read = readInventory([input("", "", "")], "prompt");

    expect(read).toMatchObject({ access: "prompt", connected: true, devices: [] });
  });

  test("reports denied access", () => {
    expect(readInventory([input("", "", "")], "denied").access).toBe("denied");
  });

  test("trusts labels over a browser that cannot report the permission", () => {
    expect(readInventory([YETI], null).access).toBe("granted");
  });

  test("reports nothing connected when access is granted and no input exists", () => {
    const output: MediaInput = { ...YETI, kind: "audiooutput" };
    expect(readInventory([output], "granted")).toMatchObject({
      access: "granted",
      connected: false,
      devices: [],
    });
  });

  test("numbers microphones that share a name and names the ones without a label", () => {
    const read = readInventory([YETI, { ...YETI, deviceId: "b" }, input("c", "")], "granted");

    expect(read.devices.map((device) => device.label)).toEqual([
      "Yeti Nano 1",
      "Yeti Nano 2",
      "Microphone 3",
    ]);
  });
});

describe("selectMicrophone", () => {
  test("uses the system default when nothing was chosen", () => {
    expect(select(null)).toEqual({ kind: "default", label: "Yeti Nano" });
  });

  test("keeps a choice saved on the server by an older version when it is connected", () => {
    expect(select(null, inventory, "headset")).toMatchObject({ kind: "device", id: "headset" });
    expect(select(null, inventory, "gone")).toMatchObject({ kind: "default" });
  });

  test("requests a choice saved by an older version while the browser withholds device names", () => {
    const withheld = readInventory([input("", "", "")], "prompt");
    for (const from of [withheld, NO_MICROPHONES]) {
      const selected = select(null, from, "headset");
      expect(captureIdOf(selected)).toBe("headset");
      expect(microphoneName(selected)).toBe("Saved microphone");
    }
    expect(select(null, withheld, "default")).toMatchObject({ kind: "default" });
    expect(select(null, withheld, "")).toMatchObject({ kind: "default" });
  });

  test("keeps requesting the communications alias saved by an older version", () => {
    expect(captureIdOf(select(null, inventory, "communications"))).toBe("communications");
  });

  test("prefers an explicit system default over the older saved choice", () => {
    expect(select({ kind: "default" }, inventory, "headset")).toMatchObject({ kind: "default" });
  });

  test("uses the chosen microphone when it is connected", () => {
    expect(select(YETI_CHOICE)).toEqual(YETI_CHOICE);
  });

  test("follows a microphone whose id changed when its name is unique", () => {
    const renamed = readInventory([input("new-id", "Yeti Nano"), HEADSET], "granted");
    expect(select(YETI_CHOICE, renamed)).toMatchObject({ kind: "device", id: "new-id" });
  });

  test("falls back to the default and keeps the name when the choice is unplugged", () => {
    const missing = select(YETI_CHOICE, readInventory([HEADSET], "granted"));

    expect(missing).toEqual({ kind: "missing", label: "Yeti Nano" });
    expect(captureIdOf(missing)).toBe("default");
    expect(microphoneName(missing)).toBe("Yeti Nano");
  });

  test("does not pass off an identical microphone as the chosen one after it is unplugged", () => {
    const twin = { ...YETI, deviceId: "twin" };
    const chosen = choiceFor("yeti", readInventory([YETI, twin], "granted"));

    expect(select(chosen, readInventory([twin], "granted"))).toMatchObject({ kind: "missing" });
    const triplet = { ...YETI, deviceId: "triplet" };
    expect(select(chosen, readInventory([twin, triplet], "granted"))).toMatchObject({
      kind: "missing",
    });
    expect(select(chosen, readInventory([twin, YETI], "granted"))).toMatchObject({ id: "yeti" });
  });

  test("trusts the saved choice until labels are revealed", () => {
    expect(select(YETI_CHOICE, readInventory([input("", "", "")], "prompt"))).toEqual(YETI_CHOICE);
  });
});

describe("choiceFor", () => {
  test("turns a menu value into a choice and rejects an unknown one", () => {
    expect(choiceFor("default", inventory)).toEqual({ kind: "default" });
    expect(choiceFor("yeti", inventory)).toEqual(YETI_CHOICE);
    expect(choiceFor("gone", inventory)).toBeNull();
  });
});

describe("fallbackFor", () => {
  const onDefault = { microphoneId: "default", lost: false };

  test("is silent when the wanted microphone opened", () => {
    expect(fallbackFor(YETI_CHOICE, { microphoneId: "yeti", lost: false })).toBeNull();
    expect(fallbackFor({ kind: "default", label: null }, onDefault)).toBeNull();
  });

  test("reports a chosen microphone that could not open", () => {
    expect(fallbackFor(YETI_CHOICE, onDefault)).toEqual({ wanted: "Yeti Nano", lost: false });
  });

  test("describes a lost microphone with and without a known replacement", () => {
    const lost = { wanted: "Yeti Nano", lost: true };
    expect(describeFallback(lost, "Headset")).toEqual({
      title: "Yeti Nano disconnected",
      detail: "Listening on Headset instead.",
    });
    expect(describeFallback({ wanted: null, lost: true }, null)).toEqual({
      title: "The microphone disconnected",
      detail: "Listening on the system default instead.",
    });
  });
});
