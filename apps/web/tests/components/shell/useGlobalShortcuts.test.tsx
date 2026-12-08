import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { ShellShortcut } from "../../../src/components/shell/useGlobalShortcuts.ts";

type ClientModule = typeof import("react-dom/client");
type HookModule = typeof import("../../../src/components/shell/useGlobalShortcuts.ts");

let client: ClientModule;
let hook: HookModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  hook = await import("../../../src/components/shell/useGlobalShortcuts.ts");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  mock.restore();
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

function Shell({ run }: { readonly run: (action: ShellShortcut) => void }) {
  hook.useGlobalShortcuts(false, run);
  return <textarea data-composer-input="" />;
}

const mount = async (run: (action: ShellShortcut) => void) => {
  const host = document.createElement("div");
  document.body.append(host);
  root = client.createRoot(host);
  await act(async () => root?.render(<Shell run={run} />));
  const composer = document.querySelector<HTMLTextAreaElement>("[data-composer-input]");
  if (composer === null) throw new Error("The composer did not render.");
  return composer;
};

const press = (target: EventTarget, init: KeyboardEventInit) => {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
};

describe("useGlobalShortcuts", () => {
  test("lets plain typing in the composer through without querying the document", async () => {
    const run = mock((_action: ShellShortcut) => {});
    const composer = await mount(run);
    const query = spyOn(document, "querySelector");
    const queryAll = spyOn(document, "querySelectorAll");

    for (const key of ["h", "e", "L", " ", "Enter", "Backspace", "ArrowLeft", "1"]) {
      expect(press(composer, { key }).defaultPrevented).toBe(false);
    }

    expect(query).not.toHaveBeenCalled();
    expect(queryAll).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  test("runs a modifier chord and takes it from the page", async () => {
    const run = mock((_action: ShellShortcut) => {});
    const composer = await mount(run);

    const event = press(composer, { key: "k", ctrlKey: true });

    expect(event.defaultPrevented).toBe(true);
    expect(run).toHaveBeenCalledWith({ kind: "toggle-search" });
  });

  test("focuses the composer on a bare slash only while no dialog is open", async () => {
    const composer = await mount(() => {});
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);

    expect(press(document.body, { key: "/" }).defaultPrevented).toBe(false);

    dialog.remove();
    expect(press(document.body, { key: "/" }).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(composer);
  });

  test("keeps one window listener across renders and calls the latest handler", async () => {
    const added = spyOn(window, "addEventListener");
    const first = mock((_action: ShellShortcut) => {});
    const latest = mock((_action: ShellShortcut) => {});
    await mount(first);

    await act(async () => root?.render(<Shell run={latest} />));
    await act(async () => root?.render(<Shell run={latest} />));
    press(document.body, { key: "b", ctrlKey: true });

    const keydownListeners = added.mock.calls.filter(([type]) => type === "keydown");
    expect(keydownListeners).toHaveLength(1);
    expect(first).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledWith({ kind: "toggle-sidebar" });
  });
});
