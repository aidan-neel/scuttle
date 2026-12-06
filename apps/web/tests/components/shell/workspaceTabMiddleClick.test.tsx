import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import {
  WorkspaceTabButton,
  type TabMenuActions,
} from "../../../src/components/shell/WorkspaceTabParts.tsx";

type ClientModule = typeof import("react-dom/client");

let client: ClientModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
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

const renderTab = async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const close = mock(() => undefined);
  const onSelect = mock(() => undefined);
  const menu: TabMenuActions = { rename: null, close, closeOthers: null, closeToRight: null };
  await act(async () => {
    root = client.createRoot(host);
    root.render(
      <WorkspaceTabButton
        label="Ada"
        tabKey="thread:ada"
        active={false}
        menu={menu}
        onSelect={onSelect}
        onPrefetch={() => undefined}
      >
        Ada
      </WorkspaceTabButton>,
    );
  });
  const tab = host.querySelector<HTMLButtonElement>('[role="tab"]');
  if (tab === null) throw new Error("The workspace tab did not render.");
  return { tab, close, onSelect };
};

const fire = async (tab: HTMLElement, type: string, button: number) => {
  await act(async () => {
    tab.dispatchEvent(new MouseEvent(type, { button, bubbles: true, cancelable: true }));
  });
};

describe("middle-click on a workspace tab", () => {
  test("a middle press and release closes the tab exactly once", async () => {
    const { tab, close } = await renderTab();
    await fire(tab, "mousedown", 1);
    await fire(tab, "mouseup", 1);
    await fire(tab, "auxclick", 1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  test("a middle press and release closes the tab when WebKit sends no auxclick", async () => {
    const { tab, close } = await renderTab();
    await fire(tab, "mousedown", 1);
    await fire(tab, "mouseup", 1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  test("a middle release without a press on this tab does not close it", async () => {
    const { tab, close } = await renderTab();
    await fire(tab, "mouseup", 1);
    expect(close).toHaveBeenCalledTimes(0);
  });

  test("a middle click does not select the tab", async () => {
    const { tab, onSelect } = await renderTab();
    await fire(tab, "mousedown", 1);
    await fire(tab, "mouseup", 1);
    await fire(tab, "click", 1);
    expect(onSelect).toHaveBeenCalledTimes(0);
  });

  test("a primary click still selects the tab", async () => {
    const { tab, onSelect, close } = await renderTab();
    await fire(tab, "click", 0);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(0);
  });
});
