import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { isHistoryBackspace } from "../../src/lib/globalShortcuts.ts";

const guard = (event: KeyboardEvent) => {
  if (isHistoryBackspace(event)) event.preventDefault();
};

beforeAll(() => {
  GlobalRegistrator.register();
  window.addEventListener("keydown", guard);
});

afterEach(() => {
  document.body.innerHTML = "";
});

afterAll(async () => {
  window.removeEventListener("keydown", guard);
  await GlobalRegistrator.unregister();
});

function mount<T extends HTMLElement>(html: string): T {
  document.body.innerHTML = html;
  const target = document.body.querySelector<T>("[data-target]");
  if (target === null) throw new Error(`No [data-target] in ${html}`);
  return target;
}

function pressBackspace(target: EventTarget, modifiers: Partial<KeyboardEventInit> = {}) {
  const event = new KeyboardEvent("keydown", {
    key: "Backspace",
    bubbles: true,
    cancelable: true,
    ...modifiers,
  });
  target.dispatchEvent(event);

  return event;
}

describe("history Backspace guard", () => {
  test.each([
    ["a button", "<button data-target>Model</button>"],
    ["a checkbox", '<input data-target type="checkbox">'],
    ["a radio", '<input data-target type="radio">'],
    ["a range slider", '<input data-target type="range">'],
    ["an input button", '<input data-target type="button" value="Go">'],
    ["a select", "<select data-target><option>One</option></select>"],
    ["a read-only text input", '<input data-target type="text" readonly>'],
    ["a read-only textarea", "<textarea data-target readonly></textarea>"],
    ["a non-editable island", '<div contenteditable="false"><span data-target>x</span></div>'],
  ])("prevents Back navigation when Backspace lands on %s", (_, html) => {
    expect(pressBackspace(mount(html)).defaultPrevented).toBe(true);
  });

  test("prevents Back navigation when Backspace lands on the body", () => {
    expect(pressBackspace(document.body).defaultPrevented).toBe(true);
  });

  test("prevents Forward navigation for Shift+Backspace on a button", () => {
    const button = mount("<button data-target>Close</button>");

    expect(pressBackspace(button, { shiftKey: true }).defaultPrevented).toBe(true);
  });

  test.each([
    ["a text input", '<input data-target type="text">'],
    ["a search input", '<input data-target type="search">'],
    ["a url input", '<input data-target type="url">'],
    ["an email input", '<input data-target type="email">'],
    ["a password input", '<input data-target type="password">'],
    ["a number input", '<input data-target type="number">'],
    ["a tel input", '<input data-target type="tel">'],
    ["an input with no type", "<input data-target>"],
    ["a textarea", "<textarea data-target></textarea>"],
    ["a contenteditable root", '<div data-target contenteditable="true"></div>'],
    ["a node inside contenteditable", '<div contenteditable="true"><p data-target>hi</p></div>'],
  ])("leaves Backspace alone in %s", (_, html) => {
    const target = mount(html);

    expect(pressBackspace(target).defaultPrevented).toBe(false);
    expect(pressBackspace(target, { shiftKey: true }).defaultPrevented).toBe(false);
  });

  test.each([
    ["Cmd", { metaKey: true }],
    ["Ctrl", { ctrlKey: true }],
    ["Alt", { altKey: true }],
  ])("leaves %s+Backspace on a button alone", (_, modifiers) => {
    const button = mount("<button data-target>Model</button>");

    expect(pressBackspace(button, modifiers).defaultPrevented).toBe(false);
  });

  test("leaves other keys on a button alone", () => {
    const button = mount("<button data-target>Model</button>");
    const event = new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true });
    button.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
  });

  test("lets an inner handler see Backspace before the window guard", () => {
    const button = mount("<button data-target>Chip</button>");
    const seen: boolean[] = [];
    button.addEventListener("keydown", (event) => seen.push(event.defaultPrevented));

    expect(pressBackspace(button).defaultPrevented).toBe(true);
    expect(seen).toEqual([false]);
  });
});
