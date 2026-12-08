import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import type { ScuttleUpdateView } from "../../../src/lib/appUpdate.ts";

type ButtonModule = typeof import("../../../src/components/shell/SidebarUpdateButton.tsx");

let sidebar: ButtonModule;
let client: typeof import("react-dom/client");

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  sidebar = await import("../../../src/components/shell/SidebarUpdateButton.tsx");
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const renderText = async (view: ScuttleUpdateView): Promise<string> => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = client.createRoot(container);
  await act(async () => root.render(<sidebar.SidebarUpdateView view={view} />));
  const text = container.textContent ?? "";
  await act(async () => root.unmount());
  container.remove();

  return text;
};

describe("SidebarUpdateView", () => {
  test.each<[ScuttleUpdateView, string]>([
    [{ kind: "install", version: "0.4.2", switchesTrack: false }, "Update to v0.4.2"],
    [{ kind: "install", version: "0.5.1", switchesTrack: true }, "Switch to v0.5.1"],
    [{ kind: "downloading", version: "0.4.2", progress: 42 }, "Updating… 42%"],
    [{ kind: "restart" }, "Restart to update"],
    [{ kind: "restarting" }, "Restarting…"],
    [{ kind: "reload" }, "Reload to update"],
  ])("show %o as %s", async (view, label) => {
    expect(await renderText(view)).toContain(label);
  });

  test.each<ScuttleUpdateView>([
    { kind: "up-to-date" },
    { kind: "checking" },
    { kind: "error", message: "offline" },
  ])("render nothing for %o", async (view) => {
    expect(await renderText(view)).toBe("");
  });
});
