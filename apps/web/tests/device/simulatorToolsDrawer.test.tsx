import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { DeviceActionInput, DeviceDetail } from "@scuttle/contracts";
import { act } from "react";
import {
  buildAppAction,
  buildLocation,
  buildOpenUrl,
  buildPush,
} from "../../src/components/device/toolsDrawerModel.ts";
import type { DeviceActions } from "../../src/components/device/useDeviceDetail.ts";

type DrawerModule = typeof import("../../src/components/device/SimulatorToolsDrawer.tsx");
let drawer: DrawerModule;
let client: typeof import("react-dom/client");
let root: import("react-dom/client").Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  drawer = await import("../../src/components/device/SimulatorToolsDrawer.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const DETAIL = {
  hostId: "local",
  deviceId: "SIM-1",
  platform: "ios",
  foregroundApp: { id: "com.example.tide" },
  appearance: "light",
  textSize: "default",
  toggles: { reduceMotion: false },
} as unknown as DeviceDetail;

const render = async (onShowAx = mock((_show: boolean) => undefined)) => {
  const act_ = mock(async (_input: DeviceActionInput, _done: string) => true);
  const actions: DeviceActions = {
    detail: DETAIL,
    feedback: { kind: "idle" },
    busy: false,
    act: act_,
    refresh: () => undefined,
  };
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () =>
    root?.render(
      <drawer.SimulatorToolsDrawer
        actions={actions}
        showAx={false}
        onShowAxChange={onShowAx}
        onClose={() => undefined}
      />,
    ),
  );
  return { act: act_, onShowAx };
};

const byText = (text: string) =>
  [...document.querySelectorAll<HTMLElement>("button, label")].find(
    (node) => node.textContent?.trim() === text,
  );

const click = async (node: Element | null | undefined) => {
  if (!(node instanceof HTMLElement)) throw new Error("Missing element");
  await act(async () => node.click());
};

const type = async (label: string, value: string) => {
  const input = document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (input === null) throw new Error(`No ${label} input`);
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

describe("SimulatorToolsDrawer", () => {
  test("shows the foreground app and switches the appearance to Dark", async () => {
    const { act: run } = await render();
    expect(document.querySelector("[data-foreground-app]")?.textContent).toBe("com.example.tide");
    const dark = [...document.querySelectorAll('[role="radio"]')].find(
      (n) => n.textContent === "Dark",
    );
    await click(dark);
    expect(run).toHaveBeenCalledWith(
      { type: "setAppearance", value: "dark" },
      "Appearance set to Dark.",
    );
  });

  test("opens a deep link and refuses one without a scheme", async () => {
    const { act: run } = await render();
    await type("Deep link URL", "not a link");
    await click(byText("Open link"));
    expect(run).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("A link needs a scheme");

    await type("Deep link URL", "tidepool://onboarding/plan");
    await click(byText("Open link"));
    expect(run).toHaveBeenCalledWith(
      { type: "openUrl", url: "tidepool://onboarding/plan" },
      "Opened tidepool://onboarding/plan.",
    );
  });

  test("toggles Reduce Motion and the local AX overlay", async () => {
    const { act: run, onShowAx } = await render();
    await click(document.querySelector('[aria-label="Reduce Motion"]'));
    expect(run).toHaveBeenCalledWith(
      { type: "setToggle", setting: "reduceMotion", value: true },
      "Reduce Motion turned on.",
    );
    await click(document.querySelector('[aria-label="AX Overlay"]'));
    expect(onShowAx.mock.calls[0]?.[0]).toBe(true);
  });

  test("launches the foreground app when no bundle ID is typed", async () => {
    const { act: run } = await render();
    await click(byText("Launch"));
    expect(run).toHaveBeenCalledWith(
      { type: "launchApp", appId: "com.example.tide" },
      "Launched com.example.tide.",
    );
  });
});

describe("tools drawer model", () => {
  test("validates coordinates before setting a location", () => {
    expect(buildLocation("37.33", "-122.01")).toMatchObject({
      kind: "ok",
      input: { type: "setLocation", latitude: 37.33, longitude: -122.01 },
    });
    expect(buildLocation("91", "0")).toEqual({
      kind: "invalid",
      message: "Latitude must be a number from -90 to 90.",
    });
    expect(buildLocation("0", "east")).toMatchObject({ kind: "invalid" });
  });

  test("accepts custom schemes and https links only", () => {
    expect(buildOpenUrl("https://example.com/a")).toMatchObject({ kind: "ok" });
    expect(buildOpenUrl("myapp://x")).toMatchObject({ kind: "ok" });
    expect(buildOpenUrl("")).toMatchObject({ kind: "invalid" });
    expect(buildOpenUrl("example.com")).toMatchObject({ kind: "invalid" });
  });

  test("checks bundle IDs and builds an APNs alert payload", () => {
    expect(buildAppAction("terminateApp", " com.example.app ")).toMatchObject({
      input: { type: "terminateApp", appId: "com.example.app" },
    });
    expect(buildAppAction("launchApp", "bad id")).toMatchObject({ kind: "invalid" });
    expect(buildPush("com.example.app", "Hi", "")).toMatchObject({
      input: {
        type: "sendPush",
        appId: "com.example.app",
        payload: { aps: { alert: { title: "Hi" }, sound: "default" } },
      },
    });
    expect(buildPush("com.example.app", " ", "")).toMatchObject({ kind: "invalid" });
  });
});
