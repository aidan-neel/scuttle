import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { escapeLeavesSettings } from "../../../src/components/settings/settingsEscape.ts";

beforeAll(() => GlobalRegistrator.register());

afterAll(() => GlobalRegistrator.unregister());

type Handled = (event: KeyboardEvent) => void;

const pressEscapeOn = (
  target: Element,
  { handled, init }: { handled?: Handled; init?: KeyboardEventInit } = {},
) => {
  let closes = false;
  const inner = (event: Event) => handled?.(event as KeyboardEvent);
  const outer = (event: Event) => {
    closes = escapeLeavesSettings(event as KeyboardEvent);
  };
  target.addEventListener("keydown", inner);
  window.addEventListener("keydown", outer);
  target.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...init }),
  );
  target.removeEventListener("keydown", inner);
  window.removeEventListener("keydown", outer);
  return closes;
};

const mount = (html: string) => {
  const container = document.createElement("div");
  container.innerHTML = html;
  document.body.append(container);
  return container;
};

describe("Escape on the Settings page", () => {
  test("closes Settings when focus is on the page itself", () => {
    expect(pressEscapeOn(document.body)).toBe(true);
  });

  test("leaves Settings open for a key that is not Escape", () => {
    expect(pressEscapeOn(document.body, { init: { key: "Enter" } })).toBe(false);
  });

  test("leaves Settings open while an open dialog has focus", () => {
    const container = mount('<div role="dialog"><button id="inside">Remove</button></div>');
    const button = container.querySelector("button")!;

    expect(pressEscapeOn(button)).toBe(false);
    container.remove();
  });

  test("leaves Settings open for an open menu, listbox or tooltip", () => {
    const container = mount(
      '<div role="menu"><button>Copy</button></div><div role="tooltip"><span>Hint</span></div>',
    );

    expect(pressEscapeOn(container.querySelector("button")!)).toBe(false);
    expect(pressEscapeOn(container.querySelector("span")!)).toBe(false);
    container.remove();
  });

  test("leaves Settings open for a key a control already handled", () => {
    const container = mount('<button id="chart">Usage</button>');
    const handled: Handled = (event) => event.preventDefault();

    expect(pressEscapeOn(container.querySelector("button")!, { handled })).toBe(false);
    container.remove();
  });

  test("leaves Settings open for Escape pressed mid-IME composition", () => {
    expect(pressEscapeOn(document.body, { init: { isComposing: true } })).toBe(false);
  });

  test("leaves Settings open while a text field holds text", () => {
    const container = mount('<input type="search" value="usage" />');

    expect(pressEscapeOn(container.querySelector("input")!)).toBe(false);
    container.remove();
  });

  test("closes Settings from an empty text field", () => {
    const container = mount('<input type="search" value="" />');

    expect(pressEscapeOn(container.querySelector("input")!)).toBe(true);
    container.remove();
  });

  test("leaves Settings open while a textarea holds text", () => {
    const container = mount("<textarea>draft</textarea>");

    expect(pressEscapeOn(container.querySelector("textarea")!)).toBe(false);
    container.remove();
  });

  test("closes Settings from a checkbox, which holds no text", () => {
    const container = mount('<input type="checkbox" checked />');

    expect(pressEscapeOn(container.querySelector("input")!)).toBe(true);
    container.remove();
  });
});
