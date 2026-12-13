import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { ThreadRowActions } from "../../../src/components/shell/ThreadRowMenu.tsx";
import { makeThread } from "../../support/workspaceFixtures.ts";

type OptionsModule = typeof import("../../../src/components/shell/ThreadRowMenu.tsx");

const TITLE = "Add rate limits";

let options: OptionsModule;
let reactDom: typeof import("react-dom/client");
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  reactDom = await import("react-dom/client");
  options = await import("../../../src/components/shell/ThreadRowMenu.tsx");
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

const actions = (): ThreadRowActions => ({
  open: mock(),
  settle: mock(),
  stop: mock(),
  remove: mock(),
  rename: mock(),
  openWorkers: mock(),
  moveEnvironment: mock(),
  promoteToBot: mock(),
  organize: mock(),
  snooze: mock(),
});

const renderOptions = async () => {
  const host = document.createElement("div");
  document.body.append(host);
  root = reactDom.createRoot(host);
  await act(async () =>
    root?.render(
      <options.ThreadRowOptions
        thread={makeThread("t-1", { title: TITLE })}
        actions={actions()}
        workerCount={0}
        promotable
      />,
    ),
  );

  return host;
};

const optionsButton = () =>
  document.querySelector<HTMLButtonElement>(`button[aria-label="${TITLE} options"]`);

const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];

describe("ThreadRowOptions", () => {
  test("renders a plain options button before the row is engaged", async () => {
    await renderOptions();

    const button = optionsButton();
    expect(button).not.toBeNull();
    expect(button?.getAttribute("aria-haspopup")).toBe("menu");
    expect(button?.tabIndex).toBe(0);
    expect(button?.hasAttribute("aria-expanded")).toBe(false);
    expect(menuItems()).toHaveLength(0);
  });

  test("opens the menu on the first click of the placeholder", async () => {
    await renderOptions();
    const button = optionsButton();
    if (button === null) throw new Error("No options button rendered.");

    await act(async () => button.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

    expect(menuItems().some((item) => item.textContent?.includes("Settle thread"))).toBe(true);
  });

  test("opens the menu from a focused placeholder without a second click", async () => {
    await renderOptions();
    const button = optionsButton();
    if (button === null) throw new Error("No options button rendered.");

    await act(async () => button.focus());
    expect(optionsButton()).toBe(button);

    await act(async () => button.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

    expect(menuItems().length).toBeGreaterThan(0);
  });

  test("mounts the menu trigger on a mouse hover, before any click", async () => {
    await renderOptions();
    const button = optionsButton();
    if (button === null) throw new Error("No options button rendered.");

    await act(async () => {
      button.dispatchEvent(
        new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }),
      );
    });

    expect(optionsButton()?.getAttribute("aria-expanded")).toBe("false");
    expect(menuItems()).toHaveLength(0);
  });

  test("opens on the click that follows a mouse hover", async () => {
    await renderOptions();
    const placeholder = optionsButton();
    if (placeholder === null) throw new Error("No options button rendered.");

    await act(async () => {
      placeholder.dispatchEvent(
        new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }),
      );
    });
    const trigger = optionsButton();
    if (trigger === null) throw new Error("The menu trigger did not mount.");

    await act(async () => trigger.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));

    expect(menuItems().some((item) => item.textContent?.includes("Settle thread"))).toBe(true);
  });
});
