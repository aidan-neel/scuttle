import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act, useState } from "react";
import type { Root } from "react-dom/client";

const LABEL = "Search issues";

let client: typeof import("react-dom/client");
let module: typeof import("../../../src/components/ui/ToolbarSearch.tsx");
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  module = await import("../../../src/components/ui/ToolbarSearch.tsx");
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

const render = async (initial = "") => {
  let query = initial;
  function Harness() {
    const [value, setValue] = useState(initial);
    query = value;
    return <module.ToolbarSearch label={LABEL} value={value} onChange={setValue} />;
  }

  const host = document.createElement("div");
  const outside = document.createElement("button");
  document.body.append(host, outside);
  root = client.createRoot(host);
  await act(async () => root?.render(<Harness />));

  return { host, outside, query: () => query };
};

const field = () => document.querySelector<HTMLInputElement>(`input[aria-label='${LABEL}']`);
const opener = () => document.querySelector<HTMLButtonElement>(`button[aria-label='${LABEL}']`);
const clearButton = () =>
  document.querySelector<HTMLButtonElement>("button[aria-label='Clear search']");

const click = (element: HTMLElement | null) => act(async () => element?.click());

const press = async (target: EventTarget | null, key: string) => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  await act(async () => {
    target?.dispatchEvent(event);
  });

  return event;
};

describe("ToolbarSearch", () => {
  test("is a button until it is used, then a focused field with typing aids off", async () => {
    await render();
    expect(field()).toBeNull();

    await click(opener());

    const input = field();
    expect(document.activeElement).toBe(input);
    expect(input?.placeholder).toBe(LABEL);
    expect(input?.getAttribute("autocorrect")).toBe("off");
    expect(input?.getAttribute("autocapitalize")).toBe("off");
    expect(input?.getAttribute("spellcheck")).toBe("false");
  });

  test("offers Clear only while it holds a query", async () => {
    await render();
    await click(opener());
    expect(clearButton()).toBeNull();
    await act(async () => root?.unmount());
    document.body.innerHTML = "";

    await render("reconnect");
    expect(clearButton()?.tabIndex).toBe(0);
  });

  test("Clear empties the query and keeps the field focused", async () => {
    const { query } = await render("reconnect");

    await click(clearButton());

    expect(query()).toBe("");
    expect(field()).not.toBeNull();
    expect(document.activeElement).toBe(field());
  });

  test("Escape clears, collapses and hands focus back to the button", async () => {
    const { query } = await render("reconnect");
    await act(async () => field()?.focus());

    const event = await press(field(), "Escape");

    expect(event.defaultPrevented).toBe(true);
    expect(query()).toBe("");
    expect(field()).toBeNull();
    expect(document.activeElement).toBe(opener());
  });

  test("collapses when an empty field loses focus", async () => {
    const { outside } = await render();
    await click(opener());

    await act(async () => outside.focus());

    expect(field()).toBeNull();
    expect(document.activeElement).toBe(outside);
  });

  test("stays open when a field with a query loses focus", async () => {
    const { outside } = await render("reconnect");
    await act(async () => field()?.focus());

    await act(async () => outside.focus());

    expect(field()?.value).toBe("reconnect");
  });

  test("a bare slash opens and focuses the field", async () => {
    const { outside } = await render();
    outside.focus();

    const event = await press(outside, "/");

    expect(event.defaultPrevented).toBe(true);
    expect(field()).not.toBeNull();
    expect(document.activeElement).toBe(field());
  });

  test("a slash typed into a text field is left alone", async () => {
    await render("owner");

    const event = await press(field(), "/");

    expect(event.defaultPrevented).toBe(false);
  });

  test("a slash does nothing while a dialog is open", async () => {
    const { outside } = await render();
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);

    const event = await press(outside, "/");

    expect(event.defaultPrevented).toBe(false);
    expect(field()).toBeNull();
  });

  test("the slash shortcut ends when the field unmounts", async () => {
    const { outside } = await render();
    await act(async () => root?.unmount());
    root = null;

    const event = await press(outside, "/");

    expect(event.defaultPrevented).toBe(false);
  });
});
