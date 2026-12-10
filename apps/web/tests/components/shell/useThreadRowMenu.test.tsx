import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import type { ContextMenu } from "@base-ui/react/context-menu";
import { act } from "react";
import type { Root } from "react-dom/client";

type HookModule = typeof import("../../../src/components/shell/useThreadRowMenu.ts");
type Menu = ReturnType<HookModule["useThreadRowMenu"]>;

let hook: HookModule;
let reactDom: typeof import("react-dom/client");
let root: Root | null = null;
let latest: Menu | null = null;
let renders = 0;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  reactDom = await import("react-dom/client");
  hook = await import("../../../src/components/shell/useThreadRowMenu.ts");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  latest = null;
  renders = 0;
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

function Probe() {
  latest = hook.useThreadRowMenu();
  renders += 1;

  return <p>{latest.menuThreadId ?? "none"}</p>;
}

const mount = async () => {
  const host = document.createElement("div");
  document.body.append(host);
  root = reactDom.createRoot(host);
  await act(async () => root?.render(<Probe />));

  return host;
};

const row = (id: string) => {
  const item = document.createElement("li");
  item.dataset["threadId"] = id;
  const label = document.createElement("span");
  item.append(label);
  document.body.append(item);

  return label;
};

const details = (target: EventTarget | null) => {
  const state = { canceled: false };
  const value = {
    event: { target },
    cancel: () => {
      state.canceled = true;
    },
  } as unknown as ContextMenu.Root.ChangeEventDetails;

  return { state, value };
};

const current = (): Menu => {
  if (latest === null) throw new Error("The probe has not rendered.");

  return latest;
};

describe("useThreadRowMenu", () => {
  test("does not re-render the list when a row is right-clicked before the menu opens", async () => {
    await mount();
    const before = renders;

    current().triggerProps.onContextMenu({ target: row("t-1") });

    expect(renders).toBe(before);
  });

  test("names the row once the menu opens on it", async () => {
    const host = await mount();
    const { value } = details(row("t-2"));

    await act(async () => current().onOpenChange(true, value));

    expect(host.textContent).toBe("t-2");
  });

  test("falls back to the row that was pressed when the open event carries no row", async () => {
    const host = await mount();
    current().triggerProps.onTouchStart({ target: row("t-3") });

    await act(async () => current().onOpenChange(true, details(document.body).value));

    expect(host.textContent).toBe("t-3");
  });

  test("cancels the menu when nothing under the pointer is a thread row", async () => {
    const host = await mount();
    const { state, value } = details(document.body);

    await act(async () => current().onOpenChange(true, value));

    expect(state.canceled).toBe(true);
    expect(host.textContent).toBe("none");
  });

  test("keeps the row mounted when the menu closes", async () => {
    const host = await mount();
    await act(async () => current().onOpenChange(true, details(row("t-4")).value));

    await act(async () => current().onOpenChange(false, details(null).value));

    expect(host.textContent).toBe("t-4");
  });
});
