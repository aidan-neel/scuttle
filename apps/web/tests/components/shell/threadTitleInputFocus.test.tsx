import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import { ThreadTitleInput } from "../../../src/components/shell/ThreadTitleInput.tsx";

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

const nextFrame = () =>
  act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

const render = async (title: string) => {
  const done: Array<string | null> = [];
  const elsewhere = document.createElement("button");
  const host = document.createElement("div");
  document.body.append(elsewhere, host);
  root = client.createRoot(host);
  await act(async () =>
    root?.render(<ThreadTitleInput title={title} onDone={(next) => done.push(next)} />),
  );
  const input = host.querySelector("input");
  if (input === null) throw new Error("ThreadTitleInput did not render an input");

  return { input, elsewhere, done };
};

const isSelected = (input: HTMLInputElement) =>
  input.selectionStart === 0 && input.selectionEnd === input.value.length;

const typeDraft = async (input: HTMLInputElement, value: string) => {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setValue?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

const press = (target: EventTarget, key: string) =>
  act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });

describe("ThreadTitleInput focus", () => {
  test("opens focused with the whole title selected", async () => {
    const { input } = await render("Old title");

    expect(document.activeElement).toBe(input);
    expect(isSelected(input)).toBe(true);
  });

  test("takes focus back when a closing menu restores focus before the user acts", async () => {
    const { input, elsewhere, done } = await render("Old title");
    await act(async () => elsewhere.focus());
    await nextFrame();

    expect(done).toEqual([]);
    expect(document.activeElement).toBe(input);
    expect(isSelected(input)).toBe(true);
  });

  test("saves the draft when the user presses elsewhere", async () => {
    const { input, elsewhere, done } = await render("Old title");
    await typeDraft(input, "New title");
    await act(async () => {
      elsewhere.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      elsewhere.focus();
    });

    expect(done).toEqual(["New title"]);
  });

  test("saves the draft when the user tabs away", async () => {
    const { input, elsewhere, done } = await render("Old title");
    await typeDraft(input, "Tabbed title");
    await press(input, "Tab");
    await act(async () => elsewhere.focus());

    expect(done).toEqual(["Tabbed title"]);
  });

  test("Enter saves and Escape cancels", async () => {
    const saved = await render("Old title");
    await typeDraft(saved.input, "Entered title");
    await press(saved.input, "Enter");
    expect(saved.done).toEqual(["Entered title"]);

    await act(async () => root?.unmount());
    document.body.innerHTML = "";
    const cancelled = await render("Old title");
    await typeDraft(cancelled.input, "Discarded title");
    await press(cancelled.input, "Escape");
    expect(cancelled.done).toEqual([null]);
  });
});
