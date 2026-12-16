import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import type { DesktopBackgroundServiceState, DesktopBridge } from "@scuttle/contracts";
import { act } from "react";

let client: typeof import("react-dom/client");
let row: typeof import("../../../src/components/settings/BackgroundServiceRow.tsx");
let root: import("react-dom/client").Root;
let container: HTMLElement;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  row = await import("../../../src/components/settings/BackgroundServiceRow.tsx");
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  Reflect.deleteProperty(window, "scuttleDesktop");
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const service = (enabled: boolean): DesktopBackgroundServiceState => ({
  supported: true,
  enabled,
  attached: enabled,
  status: enabled ? "running" : "not-installed",
  definitionPath: null,
  reason: null,
  error: null,
});

const desktop: DesktopBridge = {
  getDesktopInfo: async () => ({ platform: "linux", appVersion: "1", serverUrl: "" }),
  openExternal: async () => {},
  getBackgroundServiceState: async () => service(false),
  setBackgroundServiceEnabled: async (enabled) => service(enabled),
};

const render = async (bridge?: DesktopBridge, compact = false) => {
  if (bridge) Reflect.set(window, "scuttleDesktop", bridge);
  container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root.render(<row.BackgroundServiceRow compact={compact} />));
  return container.querySelector<HTMLElement>('[role="switch"]');
};

test("hides service controls in a plain browser", async () => {
  await render();
  expect(container.innerHTML).toBe("");
});

test("enables and disables the service through Desktop and reports its status", async () => {
  const writes: boolean[] = [];
  const toggle = await render({
    ...desktop,
    setBackgroundServiceEnabled: async (enabled) => {
      writes.push(enabled);
      return service(enabled);
    },
  });
  expect(container.textContent).toContain("Not installed");
  await act(async () => toggle?.click());
  expect(toggle?.getAttribute("aria-checked")).toBe("true");
  expect(container.textContent).toContain("Running");
  await act(async () => toggle?.click());
  expect(toggle?.getAttribute("aria-checked")).toBe("false");
  expect(writes).toEqual([true, false]);
});

test("shows live service failures and unsupported runtimes under Environments", async () => {
  let publish: (state: DesktopBackgroundServiceState) => void = () => {};
  const toggle = await render(
    {
      ...desktop,
      onBackgroundServiceStateChange: (listener) => {
        publish = listener;
        return () => {};
      },
    },
    true,
  );
  expect(container.textContent).toContain("This machine");
  await act(async () =>
    publish({ ...service(true), attached: false, status: "stopped", error: "Check systemd." }),
  );
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("Check systemd.");
  expect(container.textContent).toContain("Stopped");
  await act(async () =>
    publish({
      ...service(false),
      supported: false,
      status: "unsupported",
      reason: "Choose Windows.",
    }),
  );
  expect(container.textContent).toContain("Choose Windows.");
  expect(toggle?.getAttribute("aria-disabled")).toBe("true");
});

test("keeps the saved choice when Desktop rejects a switch", async () => {
  const toggle = await render({
    ...desktop,
    setBackgroundServiceEnabled: async () => {
      throw new Error("Disk full");
    },
  });
  await act(async () => toggle?.click());
  expect(toggle?.getAttribute("aria-checked")).toBe("false");
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("Disk full");
});
