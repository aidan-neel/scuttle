import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act, useState } from "react";
import type { Root } from "react-dom/client";

type ClientModule = typeof import("react-dom/client");
type FieldModule = typeof import("../../../src/components/pulls/PullRequestSearchField.tsx");

let client: ClientModule;
let fieldModule: FieldModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  fieldModule = await import("../../../src/components/pulls/PullRequestSearchField.tsx");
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
  const { PullRequestSearchField } = fieldModule;
  let query = initial;
  function Harness() {
    const [value, setValue] = useState(initial);
    query = value;
    return <PullRequestSearchField value={value} onChange={setValue} />;
  }
  const host = document.createElement("div");
  const outside = document.createElement("button");
  document.body.append(host, outside);
  await act(async () => {
    root = client.createRoot(host);
    root.render(<Harness />);
  });
  const input = host.querySelector("input");
  if (input === null) throw new Error("PullRequestSearchField did not render an input");

  return { host, input, outside, query: () => query };
};

const press = async (target: EventTarget, key: string) => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  await act(async () => {
    target.dispatchEvent(event);
  });

  return event;
};

const clearButton = (host: HTMLElement) =>
  host.querySelector<HTMLButtonElement>("button[aria-label='Clear search']");

describe("PullRequestSearchField", () => {
  test("renders an always-visible input with autocorrect, autocapitalize, and spellcheck off", async () => {
    const { input } = await render();

    expect(input.getAttribute("aria-label")).toBe("Search pull requests");
    expect(input.getAttribute("placeholder")).toBe("Search PRs…");
    expect(input.getAttribute("autocorrect")).toBe("off");
    expect(input.getAttribute("autocapitalize")).toBe("off");
    expect(input.getAttribute("autocomplete")).toBe("off");
    expect(input.getAttribute("spellcheck")).toBe("false");
    expect(document.activeElement).not.toBe(input);
  });

  test("shows the Clear button only while the query is non-empty", async () => {
    const empty = await render();
    expect(clearButton(empty.host)).toBeNull();
    await act(async () => root?.unmount());
    document.body.innerHTML = "";

    const filled = await render("scuttle#12");
    expect(clearButton(filled.host)?.tabIndex).toBe(0);
  });

  test("the Clear button empties the query and keeps focus in the input", async () => {
    const { host, input, query } = await render("ada");

    await act(async () => clearButton(host)?.click());

    expect(query()).toBe("");
    expect(host.querySelector("input")).toBe(input);
    expect(document.activeElement).toBe(input);
  });

  test("Escape with a query clears it and keeps focus in the input", async () => {
    const { input, query } = await render("ada");
    input.focus();

    const event = await press(input, "Escape");

    expect(query()).toBe("");
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(input);
  });

  test("Escape with an empty query blurs the input and leaves it mounted", async () => {
    const { host, input } = await render();
    input.focus();

    await press(input, "Escape");

    expect(document.activeElement).not.toBe(input);
    expect(host.querySelector("input")).toBe(input);
  });

  test("a bare slash outside a text field focuses the search input", async () => {
    const { input, outside } = await render();
    outside.focus();

    const event = await press(outside, "/");

    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(input);
  });

  test("a slash typed inside a text field is left alone", async () => {
    const { input } = await render("owner");
    input.focus();

    const event = await press(input, "/");

    expect(event.defaultPrevented).toBe(false);
  });

  test("a slash does not steal focus while a dialog is open", async () => {
    const { input, outside } = await render();
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);
    outside.focus();

    const event = await press(outside, "/");

    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement).not.toBe(input);
  });

  test("the slash shortcut stops after the field unmounts", async () => {
    const { outside } = await render();
    await act(async () => root?.unmount());
    root = null;

    const event = await press(outside, "/");

    expect(event.defaultPrevented).toBe(false);
  });
});
