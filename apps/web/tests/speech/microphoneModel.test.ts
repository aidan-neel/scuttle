import { describe, expect, test } from "bun:test";
import {
  captureIdOf,
  choiceFor,
  describeFallback,
  fallbackFor,
  type MediaInput,
  microphoneName,
  microphoneNote,
  NO_MICROPHONES,
  openedName,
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
const COMMUNICATIONS = input("communications", "Communications - Headset", "g2");
const inventory = readInventory([ALIAS, YETI, HEADSET], "granted");
const YETI_CHOICE = { kind: "device", id: "yeti", label: "Yeti Nano" } as const;

const select = (
  choice: Parameters<typeof selectMicrophone>[0]["choice"],
  from = inventory,
  legacyId = "default",
) => selectMicrophone({ choice, legacyId, inventory: from });

describe("readInventory", () => {
  test("lists microphones and the communications alias, and names the default by its group", () => {
    const read = readInventory([ALIAS, COMMUNICATIONS, YETI, HEADSET], "granted");

    expect(read.devices.map((device) => device.id)).toEqual(["yeti", "headset", "communications"]);
    expect(read.defaultLabel).toBe("Yeti Nano");
  });

  test("names the only microphone as the default when it is also the communications alias", () => {
    expect(readInventory([COMMUNICATIONS, HEADSET], "granted").defaultLabel).toBe("Headset");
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
    expect(select(null)).toEqual({ kind: "default", id: "default", label: "Yeti Nano" });
  });

  test("keeps a choice saved on the server by an older version when it is connected", () => {
    expect(select(null, inventory, "headset")).toMatchObject({ kind: "device", id: "headset" });
    expect(select(null, inventory, "gone")).toMatchObject({ kind: "default" });
  });

  test("asks for a choice saved by an older version before it is listed, and quietly falls back", () => {
    const selected = select(null, inventory, "reconnecting");

    expect(captureIdOf(selected)).toBe("reconnecting");
    expect(microphoneName(selected)).toBe("Yeti Nano");
    expect(fallbackFor(selected, { microphoneId: "default", lost: false })).toBeNull();
    expect(openedName(selected, { microphoneId: "default" })).toBeNull();
    expect(openedName(selected, { microphoneId: "reconnecting" })).toBe("Saved microphone");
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

  test("uses the communications alias saved by an older version while the browser offers it", () => {
    const offered = readInventory([ALIAS, COMMUNICATIONS, YETI, HEADSET], "granted");

    expect(captureIdOf(select(null, offered, "communications"))).toBe("communications");
    expect(select(null, inventory, "communications")).toMatchObject({ kind: "default" });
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

  test("trusts the saved choice until labels are revealed", () => {
    expect(select(YETI_CHOICE, readInventory([input("", "", "")], "prompt"))).toEqual(YETI_CHOICE);
  });
});

describe("a saved microphone is used by its id, or by a name the browser gave to one device", () => {
  const yeti = (id: string) => input(id, "Yeti Nano");
  const unnamed = (id: string) => input(id, "");
  const cases: ReadonlyArray<
    readonly [
      when: string,
      saved: string,
      before: ReadonlyArray<MediaInput>,
      after: ReadonlyArray<MediaInput>,
      used: string | null,
    ]
  > = [
    ["its id changed and its name is unique", "a", [yeti("a")], [yeti("z"), HEADSET], "z"],
    ["it is unplugged", "a", [yeti("a")], [HEADSET], null],
    ["its id is gone and two now share its name", "a", [yeti("a")], [yeti("y"), yeti("z")], null],
    ["one of two is left", "a", [yeti("a"), yeti("b")], [yeti("b")], null],
    ["the first of two is left", "b", [yeti("a"), yeti("b")], [yeti("a")], null],
    ["two of three are left", "a", [yeti("a"), yeti("b"), yeti("c")], [yeti("b"), yeti("c")], null],
    [
      "another is called what its number made it",
      "a",
      [yeti("a"), yeti("b")],
      [input("v", "Yeti Nano 1"), yeti("b")],
      null,
    ],
    ["it is the one left", "b", [yeti("a"), yeti("b")], [yeti("b")], "b"],
    ["its twin is listed first", "a", [yeti("a"), yeti("b")], [yeti("b"), yeti("a")], "a"],
    ["another unnamed one is left", "a", [unnamed("a"), HEADSET], [unnamed("b"), HEADSET], null],
    ["it has no name", "a", [unnamed("a"), HEADSET], [HEADSET, unnamed("a")], "a"],
    [
      "the communications device changes",
      "communications",
      [COMMUNICATIONS, YETI],
      [{ ...COMMUNICATIONS, label: "Communications - Yeti Nano", groupId: "g1" }, YETI],
      "communications",
    ],
    ["the communications alias is gone", "communications", [COMMUNICATIONS, HEADSET], [YETI], null],
  ];
  for (const [when, saved, before, after, used] of cases) {
    test(`${used === null ? "falls back" : `uses ${used}`} when ${when}`, () => {
      const choice = choiceFor(saved, readInventory(before, "granted"));
      const now = select(choice, readInventory(after, "granted"));

      expect(choice).toMatchObject({ id: saved });
      expect(now.kind === "device" ? now.id : now.kind).toBe(used ?? "missing");
    });
  }
});

describe("microphoneNote", () => {
  const chosen = { kind: "default", id: "default", label: null } as const;
  const inventory = (access: "granted" | "prompt" | "denied", connected: boolean) => ({
    access,
    connected,
    devices: [],
    defaultLabel: null,
  });

  test("does not offer to allow access when no microphone is connected to allow", () => {
    expect(microphoneNote(inventory("prompt", false), chosen)).toEqual({ kind: "none" });
    expect(microphoneNote(inventory("granted", false), chosen)).toEqual({ kind: "none" });
  });

  test("offers to allow access when a microphone exists but its name is withheld", () => {
    expect(microphoneNote(inventory("prompt", true), chosen)).toEqual({ kind: "allow" });
  });

  test("says blocked access before anything else", () => {
    expect(microphoneNote(inventory("denied", false), chosen)).toEqual({ kind: "denied" });
  });

  test("says nothing before the inventory is known", () => {
    expect(microphoneNote(NO_MICROPHONES, chosen)).toBeNull();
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
    expect(fallbackFor({ kind: "default", id: "default", label: null }, onDefault)).toBeNull();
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
