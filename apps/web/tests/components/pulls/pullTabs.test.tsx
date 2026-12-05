import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import type { PullTab } from "../../../src/components/pulls/PullTabs.tsx";

type ClientModule = typeof import("react-dom/client");
type TabsModule = typeof import("../../../src/components/pulls/PullTabs.tsx");

let client: ClientModule;
let tabsModule: TabsModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  tabsModule = await import("../../../src/components/pulls/PullTabs.tsx");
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

const render = async (filtered: boolean) => {
  const { PullTabs } = tabsModule;
  function Harness() {
    const [tab, setTab] = useState<PullTab>("open");
    return (
      <PullTabs
        tab={tab}
        onTabChange={setTab}
        filtered={filtered}
        counts={{ open: { shown: 3, total: 30 }, watching: { shown: 0, total: 2 } }}
      />
    );
  }
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = client.createRoot(host);
    root.render(<Harness />);
  });
  const tabs = [...host.querySelectorAll<HTMLButtonElement>("[role=tab]")];

  return { open: tabs[0] as HTMLButtonElement, watching: tabs[1] as HTMLButtonElement };
};

describe("PullTabs", () => {
  test("puts the selected tab in the WebKit Tab order and roves the other", async () => {
    const { open, watching } = await render(false);

    expect(open.getAttribute("tabindex")).toBe("0");
    expect(watching.getAttribute("tabindex")).toBe("-1");
  });

  test("selects and focuses the next tab with ArrowRight and the previous with ArrowLeft", async () => {
    const { open, watching } = await render(false);
    await act(async () => open.focus());

    await act(async () => {
      open.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(watching.getAttribute("aria-selected")).toBe("true");
    expect(watching.getAttribute("tabindex")).toBe("0");
    expect(document.activeElement).toBe(watching);

    await act(async () => {
      watching.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    });
    expect(open.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(open);
  });

  test("shows the total without a filter and the match count of the total with one", async () => {
    const plain = await render(false);
    expect(plain.open.textContent).toBe("Open 30");

    await act(async () => root?.unmount());
    document.body.innerHTML = "";

    const filtered = await render(true);
    expect(filtered.open.textContent).toBe("Open 3 of 30");
    expect(filtered.watching.textContent).toBe("Watching 0 of 2");
  });
});
